// ==========================================
// 1. VARIABLES
// ==========================================

let cv;

let ready = false;


// ==========================================
// 2. LOAD OPENCV INSIDE WEB WORKER
// ==========================================

function initialize() {

    try {


        // Load OpenCV in a separate thread

        importScripts(

            "https://docs.opencv.org/4.10.0/opencv.js"

        );


        let attached = false;


        const check = instance => {


            if (

                ready ||

                typeof instance?.Mat !== "function"

            ) {

                return;

            }


            cv = instance;

            ready = true;


            clearInterval(timer);


            // Inform main thread

            postMessage({

                type: "ready"

            });

        };


        // Check OpenCV initialization

        const timer = setInterval(() => {

            try {

                const candidate = self.cv;


                if (

                    typeof candidate?.Mat === "function"

                ) {

                    check(candidate);

                } else if (

                    typeof candidate?.then === "function" &&

                    !attached

                ) {

                    attached = true;


                    candidate.then(

                        check,

                        error => postMessage({

                            type: "fatal",

                            error: String(error)

                        })

                    );

                }


            } catch (error) {

                clearInterval(timer);


                postMessage({

                    type: "fatal",

                    error: String(error)

                });

            }

        }, 100);


    } catch (error) {

        postMessage({

            type: "fatal",

            error: String(error)

        });

    }

}


// ==========================================
// 3. PUPIL DETECTION
// ==========================================

function detect(eye, debug) {


    const {

        size,

        radius,

        cx,

        cy,

        pixels

    } = eye;


    // Store OpenCV objects for memory cleanup

    const mats = [];


    const keep = matrix => {

        mats.push(matrix);

        return matrix;

    };


    try {


        // ==================================
        // STEP 1: IMAGE INPUT
        // ==================================

        const image = new ImageData(

            new Uint8ClampedArray(pixels),

            size,

            size

        );


        const src = keep(

            cv.matFromImageData(image)

        );


        const gray = keep(new cv.Mat());

        const blur = keep(new cv.Mat());

        const binary = keep(new cv.Mat());


        const mask = keep(

            cv.Mat.zeros(

                size,

                size,

                cv.CV_8UC1

            )

        );


        const contours = keep(

            new cv.MatVector()

        );


        const hierarchy = keep(

            new cv.Mat()

        );


        // ==================================
        // STEP 2: GRAYSCALE CONVERSION
        // ==================================

        cv.cvtColor(

            src,

            gray,

            cv.COLOR_RGBA2GRAY

        );


        // ==================================
        // STEP 3: GAUSSIAN BLUR
        // ==================================

        cv.GaussianBlur(

            gray,

            blur,

            new cv.Size(3, 3),

            0

        );


        // ==================================
        // STEP 4: IRIS REGION MASK
        // ==================================

        cv.circle(

            mask,

            new cv.Point(

                Math.round(cx),

                Math.round(cy)

            ),

            Math.floor(radius),

            new cv.Scalar(255),

            -1

        );


        // ==================================
        // STEP 5: OTSU THRESHOLDING
        // ==================================

        cv.threshold(

            blur,

            binary,

            0,

            255,

            cv.THRESH_BINARY_INV +

            cv.THRESH_OTSU

        );


        cv.bitwise_and(

            binary,

            mask,

            binary

        );


        // Save threshold image for Debug Mode

        const debugMask = debug

            ? new Uint8Array(binary.data)

            : null;


        // ==================================
        // STEP 6: CONTOUR DETECTION
        // ==================================

        cv.findContours(

            binary,

            contours,

            hierarchy,

            cv.RETR_EXTERNAL,

            cv.CHAIN_APPROX_NONE

        );


        let best = null;

        let score = -Infinity;


        // ==================================
        // STEP 7: ELLIPSE FITTING
        // ==================================

        for (

            let i = 0;

            i < contours.size();

            i++

        ) {


            const contour = contours.get(i);


            try {


                if (contour.rows < 5) {

                    continue;

                }


                const area =

                    cv.contourArea(contour);


                const ellipse =

                    cv.fitEllipse(contour);


                const w = ellipse.size.width;

                const h = ellipse.size.height;


                if (!(w > 0 && h > 0)) {

                    continue;

                }


                // ==========================
                // STEP 8: PUPIL MEASUREMENT
                // ==========================

                const diameter =

                    Math.sqrt(w * h);


                const ratio =

                    diameter / (2 * radius);


                const roundness =

                    Math.min(w, h) /

                    Math.max(w, h);


                const distance = Math.hypot(

                    ellipse.center.x - cx,

                    ellipse.center.y - cy

                );


                // ==========================
                // STEP 9: QUALITY CHECKS
                // ==========================

                if (

                    area < 5 ||

                    ratio < 0.15 ||

                    ratio > 0.85 ||

                    roundness < 0.5 ||

                    distance > radius * 0.45

                ) {

                    continue;

                }


                // Candidate scoring

                const candidateScore =

                    roundness -

                    distance / radius;


                if (candidateScore > score) {


                    score = candidateScore;


                    best = {

                        x: ellipse.center.x,

                        y: ellipse.center.y,

                        w,

                        h,

                        angle: ellipse.angle,

                        diameter,

                        ratio,

                        area

                    };

                }


            } finally {

                contour.delete();

            }

        }


        // ==================================
        // STEP 10: RETURN RESULTS
        // ==================================

        return {

            side: eye.side,

            best,

            debugMask

        };


    } finally {


        // ==================================
        // STEP 11: RELEASE OPENCV MEMORY
        // ==================================

        for (const matrix of mats.reverse()) {

            matrix.delete();

        }

    }

}


// ==========================================
// 4. RECEIVE DATA FROM MAIN THREAD
// ==========================================

self.onmessage = ({ data }) => {


    if (

        data.type !== "process" ||

        !ready

    ) {

        return;

    }


    try {


        // Process left and right iris regions

        const results = data.eyes.map(

            eye => detect(

                eye,

                data.debug

            )

        );


        // Send results to main thread

        postMessage({

            type: "result",

            id: data.id,

            results

        });


    } catch (error) {


        postMessage({

            type: "error",

            id: data.id,

            error: String(error)

        });

    }

};


// ==========================================
// 5. START OPENCV INITIALIZATION
// ==========================================

initialize();