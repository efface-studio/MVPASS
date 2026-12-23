#ifndef MVPASS_RANGE_APP_H
#define MVPASS_RANGE_APP_H
#include "Fixture.h"
#include "../../ipad/Lab/SFace.h"
#ifdef __cplusplus
extern "C" {
#endif
// Synchronous and fixed fixtures only. No pointers are retained after return.
typedef bool (*MVWriteRow)(void* context, const char* line);
bool measureRange(const char* folder, int stage, MVWriteRow writeRow, void* context);
#ifdef __cplusplus
}
#endif
#endif
