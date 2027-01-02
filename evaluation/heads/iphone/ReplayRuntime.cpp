#include "ReplayRuntime.h"
#include <onnxruntime_cxx_api.h>

bool FPReplayDisableTelemetry() {
    try {
        // Ort returns the same environment while at least one owner is alive.
        // Keep it across both arms, including the gap between model sessions.
        static Ort::Env environment{ORT_LOGGING_LEVEL_FATAL, "MovePassReplay"};
        environment.DisableTelemetryEvents();
        return true;
    } catch (...) {
        return false;
    }
}
