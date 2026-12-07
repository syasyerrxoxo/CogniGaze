const video = document.getElementById("camera");
const startButton = document.getElementById("start-camera");
const stopButton = document.getElementById("stop-camera");
const statusText = document.getElementById("status");

let cameraStream = null;
let requestId = 0;

function stopCamera() {
    // Cancel any pending camera request.
    requestId += 1;

    if (cameraStream) {
        cameraStream.getTracks().forEach((track) => track.stop());
        cameraStream = null;
    }

    video.srcObject = null;

    startButton.disabled = false;
    stopButton.disabled = true;
    statusText.textContent = "Camera is off.";
}

startButton.addEventListener("click", async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
        statusText.textContent =
            "Camera access is unavailable. Open this page using Live Server.";
        return;
    }

    const currentRequest = ++requestId;

    startButton.disabled = true;
    stopButton.disabled = false;
    statusText.textContent = "Waiting for camera permission...";

    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            video: {
                width: { ideal: 1280 },
                height: { ideal: 720 }
            },
            audio: false
        });

        // Release the stream if this request was cancelled.
        if (currentRequest !== requestId) {
            stream.getTracks().forEach((track) => track.stop());
            return;
        }

        cameraStream = stream;
        video.srcObject = stream;

        await video.play();

        if (currentRequest !== requestId) return;

        const settings = stream.getVideoTracks()[0].getSettings();

        statusText.textContent =
            `Camera is on (${settings.width ?? "?"} × ` +
            `${settings.height ?? "?"}). Photos and video are not saved.`;
    } catch (error) {
        if (currentRequest !== requestId) return;

        stopCamera();

        if (error.name === "NotAllowedError") {
            statusText.textContent =
                "Camera permission denied. Allow camera access and try again.";
        } else if (error.name === "NotFoundError") {
            statusText.textContent = "No camera was found.";
        } else if (error.name === "NotReadableError") {
            statusText.textContent =
                "Camera could not start. Close other apps using it and retry.";
        } else {
            statusText.textContent =
                "Unable to start the camera. Check the browser console.";
        }

        console.error("Camera error:", error);
    }
});

stopButton.addEventListener("click", stopCamera);
window.addEventListener("pagehide", stopCamera);