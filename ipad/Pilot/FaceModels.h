#ifndef MVPASS_FACE_MODELS_H
#define MVPASS_FACE_MODELS_H

#include "../Lab/SFace.h"

#ifdef __cplusplus
extern "C" {
#endif
struct FPPresentation;
struct FPPresentation *FPPresentationCreate(const char *path);
struct FPPresentation *FPCropCreate(const char *path);
bool FPCropScore(struct FPPresentation *session, const float *rgb, size_t count, float *live);
void FPPresentationDestroy(struct FPPresentation *session);
bool FPPresentationScore(struct FPPresentation *session, const float *bgr,
                         size_t count, float *live);
#ifdef __cplusplus
}
#endif
#endif
