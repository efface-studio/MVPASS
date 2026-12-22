#ifndef FACEPASS_LAB_SFACE_H
#define FACEPASS_LAB_SFACE_H
#include <stdbool.h>
#include <stddef.h>
#ifdef __cplusplus
extern "C" {
#endif

struct FPSession;
struct FPSession *FPCreate(const char *file);
void FPDestroy(struct FPSession *session);
bool FPEmbed(struct FPSession *session, const float *alignedRGB, size_t count,
             float *embedding, size_t dimensions);

#ifdef __cplusplus
}
#endif
#endif
