#pragma once
#include <stdint.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif
// BGRA, no change to the source image. Each rendered event is deterministic.
enum MVScene { STANDARD, DIM, GLARE, BLUR, TWO, EMPTY, DARK, CLIPPED, OCCLUDED, WALK };
int renderRange(const uint8_t *seed, size_t seedBytes, uint8_t *pixels, size_t bytes,
                int width, int height, int stride, int px, int index, enum MVScene scene);
#ifdef __cplusplus
}
using Scene = MVScene;
#endif
