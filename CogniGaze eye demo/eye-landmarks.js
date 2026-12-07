import {
    FaceLandmarker,
    FilesetResolver
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/vision_bundle.mjs";

const video = document.getElementById("camera");
const canvas = document.getElementById("landmark-overlay");
const ctx = canvas.getContext("2d");
const trackingStatus = document.getElementById("tracking-status");

const rightEyeCanvas = document.getElementById("right-eye-crop");
const leftEyeCanvas = document.getElementById("left-eye-crop");
const cropStatus = document.getElementById("crop-status");

const rightEyeCtx = rightEyeCanvas.getContext("2d");
const leftEyeCtx = leftEyeCanvas.getContext("2d");

function clearEyeCrops(message = "No eye image available.") {
    rightEyeCtx.clearRect(
        0, 0, rightEyeCanvas.width, rightEyeCanvas.height
    );

    leftEyeCtx.clearRect(
        0, 0, leftEyeCanvas.width, leftEyeCanvas.height
    );

    if (cropStatus.textContent !== message) {
        cropStatus.textContent = message;
    }
}

function drawEyeCrop(landmarks, indices, targetCanvas, targetCtx) {
    const sourceWidth = video.videoWidth;
    const sourceHeight = video.videoHeight;

    const points = indices.map((index) => landmarks[index]);

    const xs = points.map((point) => point.x * sourceWidth);
    const ys = points.map((point) => point.y * sourceHeight);

    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);

    const eyeWidth = maxX - minX;

    if (!Number.isFinite(eyeWidth) || eyeWidth < 2) {
        targetCtx.clearRect(
            0, 0, targetCanvas.width, targetCanvas.height
        );
        return null;
    }

    const centreX = (minX + maxX) / 2;
    const centreY = (minY + maxY) / 2;

    // Keep the crop at the same aspect ratio as its display.
    let cropWidth = eyeWidth * 1.6;
    let cropHeight =
        cropWidth * targetCanvas.height / targetCanvas.width;

    // Reduce the crop if necessary to fit within the camera image.
    const fitScale = Math.min(
        1,
        sourceWidth / cropWidth,
        sourceHeight / cropHeight
    );

    cropWidth *= fitScale;
    cropHeight *= fitScale;

    const sourceX = Math.max(
        0,
        Math.min(centreX - cropWidth / 2, sourceWidth - cropWidth)
    );

    const sourceY = Math.max(
        0,
        Math.min(centreY - cropHeight / 2, sourceHeight - cropHeight)
    );

    targetCtx.clearRect(
        0, 0, targetCanvas.width, targetCanvas.height
    );

    // Draw the original eye image without landmarks over it.
    targetCtx.imageSmoothingEnabled = true;

    targetCtx.drawImage(
        video,
        sourceX,
        sourceY,
        cropWidth,
        cropHeight,
        0,
        0,
        targetCanvas.width,
        targetCanvas.height
    );

    return eyeWidth;
}

function updateEyeCrops(landmarks) {
    // eyeContours[0] is the participant's right eye.
    const rightWidth = drawEyeCrop(
        landmarks,
        eyeContours[0],
        rightEyeCanvas,
        rightEyeCtx
    );

    const leftWidth = drawEyeCrop(
        landmarks,
        eyeContours[1],
        leftEyeCanvas,
        leftEyeCtx
    );

    if (rightWidth === null || leftWidth === null) {
        cropStatus.textContent =
            "Eye crop unavailable. Keep your whole face visible.";
        return;
    }

    const message =
        `Original eye widths: right ${Math.round(rightWidth)} px, ` +
        `left ${Math.round(leftWidth)} px. ` +
        "Enlarging the image does not add camera detail.";

    if (cropStatus.textContent !== message) {
        cropStatus.textContent = message;
    }
}

const packageBase =
    "https://cdn.jsdelivr.net/npm/" +
    "@mediapipe/tasks-vision@0.10.22-rc.20250304";

const modelUrl =
    "https://storage.googleapis.com/mediapipe-models/" +
    "face_landmarker/face_landmarker/float16/1/" +
    "face_landmarker.task";

// Eye contours.
const eyeContours = [
    [
        33, 7, 163, 144, 145, 153, 154, 155,
        133, 173, 157, 158, 159, 160, 161, 246
    ],
    [
        362, 382, 381, 380, 374, 373, 390, 249,
        263, 466, 388, 387, 386, 385, 384, 398
    ]
];

// Iris boundary landmarks and estimated centres.
// These are not pupil boundary measurements.
const irisContours = [
    [469, 470, 471, 472],
    [474, 475, 476, 477]
];

const irisCentres = [468, 473];

let model = null;
let lastVideoTime = -1;
let lastDetectionTime = 0;
let trackingFailed = false;

function setTrackingStatus(message) {
    if (trackingStatus.textContent !== message) {
        trackingStatus.textContent = message;
    }
}

function drawContour(indices, landmarks, colour) {
    ctx.beginPath();

    indices.forEach((index, position) => {
        const point = landmarks[index];

        const x = point.x * canvas.width;
        const y = point.y * canvas.height;

        if (position === 0) {
            ctx.moveTo(x, y);
        } else {
            ctx.lineTo(x, y);
        }
    });

    ctx.closePath();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    ctx.stroke();
}

function drawCentre(index, landmarks) {
    const point = landmarks[index];

    ctx.beginPath();
    ctx.arc(
        point.x * canvas.width,
        point.y * canvas.height,
        3,
        0,
        Math.PI * 2
    );

    ctx.fillStyle = "#ffdf40";
    ctx.fill();
}

function renderLoop(now) {
    requestAnimationFrame(renderLoop);

    const hasLiveCamera =
        video.srcObject?.getVideoTracks().some(
            (track) => track.readyState === "live"
        );

    if (!hasLiveCamera || video.readyState < 2 || video.paused) {
        clearEyeCrops("Start the camera to inspect your eyes.");
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        lastVideoTime = -1;

        if (model && !trackingFailed) {
            setTrackingStatus(
                "MediaPipe is ready. Start the camera."
            );
        }

        return;
    }

    if (!model || trackingFailed) return;

    // Limit detection to approximately 15 updates per second.
    // Actual speed depends on the device.
    if (
        now - lastDetectionTime < 1000 / 15 ||
        video.currentTime === lastVideoTime
    ) {
        return;
    }

    lastDetectionTime = now;
    lastVideoTime = video.currentTime;

    if (
        canvas.width !== video.videoWidth ||
        canvas.height !== video.videoHeight
    ) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
    }

    try {
        const result = model.detectForVideo(video, now);
        const landmarks = result.faceLandmarks[0];

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        if (!landmarks) {
clearEyeCrops("No face detected. Face the camera.");

            setTrackingStatus(
                "No face detected. Face the camera and check lighting."
            );
            return;
        }

        eyeContours.forEach((indices) => {
            drawContour(indices, landmarks, "#33ff99");
        });

        updateEyeCrops(landmarks);

        if (landmarks.length >= 478) {
            irisContours.forEach((indices) => {
                drawContour(indices, landmarks, "#40caff");
            });

            irisCentres.forEach((index) => {
                drawCentre(index, landmarks);
            });

            setTrackingStatus(
                "Face detected. Green: eye contours. " +
                "Blue: iris contours. Yellow: estimated iris centres."
            );
        } else {
            setTrackingStatus(
                "Eye contours detected, but iris landmarks are unavailable."
            );
        }
    } catch (error) {
        trackingFailed = true;
        ctx.clearRect(0, 0, canvas.width, canvas.height);

clearEyeCrops("Tracking failed. Refresh to retry.");

        setTrackingStatus(
            "Tracking failed. Check Console, then refresh."
        );

        console.error("MediaPipe detection error:", error);
    }
}

requestAnimationFrame(renderLoop);

async function loadMediaPipe() {
    try {
        setTrackingStatus(
            "Loading MediaPipe and its model. Please wait..."
        );

        const vision = await FilesetResolver.forVisionTasks(
            `${packageBase}/wasm`
        );

        model = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: modelUrl,
                delegate: "CPU"
            },
            runningMode: "VIDEO",
            numFaces: 1,
            outputFaceBlendshapes: false,
            outputFacialTransformationMatrixes: false
        });

        setTrackingStatus(
            "MediaPipe is ready. Start the camera."
        );
    } catch (error) {
        setTrackingStatus(
            "MediaPipe could not load. Check internet and Console, then refresh."
        );

        console.error("MediaPipe loading error:", error);
    }
}

loadMediaPipe();