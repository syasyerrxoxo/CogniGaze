// ==========================================
// 1. VARIABLES
// ==========================================

const $ = id => document.getElementById(id);

const video = $("video");
const overlay = $("overlay");
const ctx = overlay.getContext("2d");

const status = $("status");
const start = $("startBtn");
const stop = $("stopBtn");
const debug = $("debug");

let model;
let worker;
let stream;

let running = false;
let ready = false;

let raf = 0;
let last = -Infinity;
let lastVideo = -1;

let pending = null;
let sequence = 0;
let watchdog;


// Internal canvas for iris ROI

const crop = document.createElement("canvas");

const cropCtx = crop.getContext("2d", {
    willReadFrequently: true
});


// MediaPipe iris landmarks

const specs = [

    ["left", 473, [474, 475, 476, 477]],

    ["right", 468, [469, 470, 471, 472]]

];


// ==========================================
// 2. DEBUG MODE
// ==========================================

debug.onchange = () => {

    document.querySelectorAll(".debug")
        .forEach(element => {

            element.hidden = !debug.checked;

        });

};


// ==========================================
// 3. STATUS MESSAGE
// ==========================================

function message(text) {

    status.textContent = text;

}


// ==========================================
// 4. CLEAR RESULTS
// ==========================================

function clearResults() {

    ctx.clearRect(
        0,
        0,
        overlay.width,
        overlay.height
    );

    for (const [side] of specs) {

        $(side + "Data").textContent =
            "No valid detection";

        for (const suffix of ["Eye", "Mask"]) {

            const canvas = $(side + suffix);

            canvas.getContext("2d").clearRect(
                0,
                0,
                canvas.width,
                canvas.height
            );

        }

    }

}


// ==========================================
// 5. STOP CAMERA
// ==========================================

function stopCamera() {

    running = false;

    cancelAnimationFrame(raf);

    stream?.getTracks().forEach(track => {

        track.stop();

    });

    stream = null;

    video.srcObject = null;

    clearResults();

    start.disabled = !ready || !!pending;

    stop.disabled = true;

}


// ==========================================
// 6. FATAL ERROR HANDLING
// ==========================================

function fatal(text) {

    ready = false;

    clearTimeout(watchdog);

    pending = null;

    worker?.terminate();

    stopCamera();

    message(text + " — reload page to retry");

}


// ==========================================
// 7. INITIALIZE MEDIAPIPE
// ==========================================

async function initialize() {

    try {

        message("Loading MediaPipe...");

        const base =
            "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304";

        const {
            FaceLandmarker,
            FilesetResolver
        } = await import(

            base + "/vision_bundle.mjs"

        );


        const vision =
            await FilesetResolver.forVisionTasks(

                base + "/wasm"

            );


        model =
            await FaceLandmarker.createFromOptions(

                vision,

                {
                    baseOptions: {

                        modelAssetPath:
                            "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"

                    },

                    runningMode: "VIDEO",

                    numFaces: 1

                }

            );


        // ==================================
        // 8. INITIALIZE OPENCV WEB WORKER
        // ==================================

        message(
            "MediaPipe ready. Loading OpenCV Worker..."
        );

        worker = new Worker("./opencv-worker.js");


        watchdog = setTimeout(() => {

            fatal("OpenCV Worker loading timeout");

        }, 60000);


        worker.onerror = error => {

            fatal("Worker error: " + error.message);

        };


        // Receive messages from OpenCV Worker

        worker.onmessage = ({ data }) => {


            // OpenCV successfully initialized

            if (data.type === "ready") {

                clearTimeout(watchdog);

                ready = true;

                start.disabled = false;

                message(
                    "MediaPipe and OpenCV Worker ready"
                );

                return;

            }


            // Worker initialization error

            if (data.type === "fatal") {

                fatal(data.error);

                return;

            }


            // Ignore unrelated results

            if (!pending || data.id !== pending.id) {

                return;

            }


            clearTimeout(watchdog);

            const job = pending;

            pending = null;


            if (!running) {

                start.disabled = !ready;

                return;

            }


            // Processing error

            if (data.type === "error") {

                stopCamera();

                message(
                    "Pupil processing error: " +
                    data.error
                );

                return;

            }


            // Display pupil detection results

            render(job, data.results);

        };


    } catch (error) {

        fatal(
            "Initialization error: " +
            error.message
        );

    }

}


// ==========================================
// 9. START CAMERA
// ==========================================

start.onclick = async () => {

    start.disabled = true;

    try {

        stream =
            await navigator.mediaDevices.getUserMedia({

                video: {

                    width: {
                        ideal: 1280
                    },

                    height: {
                        ideal: 720
                    },

                    facingMode: "user"

                },

                audio: false

            });


        video.srcObject = stream;

        await video.play();


        overlay.width = video.videoWidth;

        overlay.height = video.videoHeight;


        running = true;

        last = -Infinity;

        lastVideo = -1;


        stop.disabled = false;

        message("Camera started");


        raf = requestAnimationFrame(frame);


    } catch (error) {

        stopCamera();

        message(
            "Camera error: " +
            error.message
        );

    }

};


// ==========================================
// 10. STOP CAMERA BUTTON
// ==========================================

stop.onclick = () => {

    stopCamera();

    message("Camera stopped");

};


// Release resources when leaving page

window.addEventListener("pagehide", () => {

    stopCamera();

    worker?.terminate();

    model?.close();

});


// ==========================================
// 11. LANDMARK COORDINATES
// ==========================================

function point(landmarks, index) {

    return {

        x:
            landmarks[index].x *
            video.videoWidth,

        y:
            landmarks[index].y *
            video.videoHeight

    };

}


// ==========================================
// 12. IRIS DETECTION AND INTERNAL ROI
// ==========================================

function getEye(
    landmarks,
    [side, centre, indices]
) {

    const p = point(landmarks, centre);


    // Calculate iris radius

    const radius = indices.reduce((sum, index) => {

        const q = point(landmarks, index);

        return sum + Math.hypot(

            q.x - p.x,

            q.y - p.y

        );

    }, 0) / indices.length;


    // Define iris region

    const size = Math.ceil(radius * 3);

    const x = Math.round(p.x - size / 2);

    const y = Math.round(p.y - size / 2);


    // Validate iris region

    if (

        radius < 3 ||

        x < 0 ||

        y < 0 ||

        x + size > video.videoWidth ||

        y + size > video.videoHeight

    ) {

        return null;

    }


    // Internal cropping only

    crop.width = size;

    crop.height = size;


    cropCtx.drawImage(

        video,

        x,
        y,
        size,
        size,

        0,
        0,
        size,
        size

    );


    const image = cropCtx.getImageData(

        0,
        0,
        size,
        size

    );


    // Display cropped image only in Debug Mode

    if (debug.checked) {

        const canvas = $(side + "Eye");

        canvas.width = size;

        canvas.height = size;

        canvas.getContext("2d").putImageData(

            image,

            0,

            0

        );

    }


    // Prepare image data for OpenCV Worker

    return {

        side,

        size,

        x,

        y,

        cx: p.x - x,

        cy: p.y - y,

        radius,

        pixels: image.data.buffer

    };

}


// ==========================================
// 13. DRAW IRIS CIRCLE
// ==========================================

function circle(x, y, radius, color) {

    ctx.strokeStyle = color;

    ctx.lineWidth = 2;

    ctx.beginPath();

    ctx.arc(

        x,

        y,

        radius,

        0,

        Math.PI * 2

    );

    ctx.stroke();

}


// ==========================================
// 14. DISPLAY DETECTION RESULTS
// ==========================================

function render(job, results) {

    ctx.clearRect(

        0,

        0,

        overlay.width,

        overlay.height

    );


    let count = 0;
for (const [side] of specs) {

    const available = job.eyes.some(
        eye => eye.side === side
    );

    if (!available) {

        $(side + "Data").textContent =
            "No valid detection";

        for (const suffix of ["Eye", "Mask"]) {

            const canvas = $(side + suffix);

            canvas.getContext("2d").clearRect(
                0,
                0,
                canvas.width,
                canvas.height
            );

        }

    }

}

    for (const eye of job.eyes) {


        // Green iris outline

        circle(

            eye.x + eye.cx,

            eye.y + eye.cy,

            eye.radius,

            "#22c55e"

        );


        const result = results.find(

            item => item.side === eye.side

        );


        const best = result?.best;


        let text =

            `Iris diameter: ${(eye.radius * 2).toFixed(2)} px\n`;


        if (best) {

            count++;


            // Red pupil outline

            ctx.strokeStyle = "#ef4444";

            ctx.beginPath();

            ctx.ellipse(

                eye.x + best.x,

                eye.y + best.y,

                best.w / 2,

                best.h / 2,

                best.angle * Math.PI / 180,

                0,

                Math.PI * 2

            );

            ctx.stroke();


            // Yellow pupil centre

            ctx.fillStyle = "#facc15";

            ctx.beginPath();

            ctx.arc(

                eye.x + best.x,

                eye.y + best.y,

                2,

                0,

                Math.PI * 2

            );

            ctx.fill();


            // Pupil measurements

            text +=

                `Pupil diameter: ${best.diameter.toFixed(2)} px\n` +

                `Pupil area: ${best.area.toFixed(2)} px²\n` +

                `Pupil-to-iris ratio: ${best.ratio.toFixed(3)}\n` +

                "Candidate detected";


        } else {

            text += "Pupil: Invalid / Not detected";

        }


        $(eye.side + "Data").textContent = text;


        // Display threshold image in Debug Mode

        if (debug.checked && result?.debugMask) {

            const canvas = $(eye.side + "Mask");

            canvas.width = eye.size;

            canvas.height = eye.size;


            const image = new ImageData(

                eye.size,

                eye.size

            );


            result.debugMask.forEach((value, index) => {

                image.data.set(

                    [value, value, value, 255],

                    index * 4

                );

            });


            canvas.getContext("2d").putImageData(

                image,

                0,

                0

            );

        }

    }


    message(

        `Face detected | Pupil candidates: ${count}/2`

    );

}


// ==========================================
// 15. REAL-TIME DETECTION
// ==========================================

function frame(now) {

    if (!running) return;


    try {


        // Maximum processing rate: 10 FPS
        // Only one pending worker request

        if (

            !pending &&

            now - last >= 100 &&

            video.readyState >= 2 &&

            video.currentTime !== lastVideo

        ) {


            last = now;

            lastVideo = video.currentTime;


            // MediaPipe face and iris detection

            const result = model.detectForVideo(
    video,
    performance.now()
);

if (!result.faceLandmarks.length) {

    clearResults();

    message("Face not detected");

} else {


                const eyes = specs.map(

                    spec => getEye(

                        result.faceLandmarks[0],

                        spec

                    )

                ).filter(Boolean);


                if (eyes.length) {


                    const id = ++sequence;


                    pending = {

                        id,

                        eyes

                    };


                    // Send iris images to OpenCV Worker

                    worker.postMessage(

                        {

                            type: "process",

                            id,

                            eyes,

                            debug: debug.checked

                        },

                        eyes.map(eye => eye.pixels)

                    );


                    // Processing timeout

                    watchdog = setTimeout(() => {

                        fatal("Pupil processing timeout");

                    }, 10000);


                } else {

                   clearResults();

    message("Iris region unavailable");

                }

            }

        }


    } catch (error) {

        fatal(

            "Detection error: " +

            error.message

        );

        return;

    }


    raf = requestAnimationFrame(frame);

}


// ==========================================
// 16. START INITIALIZATION
// ==========================================

initialize();