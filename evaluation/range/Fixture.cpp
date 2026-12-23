#include "Fixture.h"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <vector>

namespace {
void draw(const uint8_t* seed, uint8_t* dst, int w, int h, int stride, int px,
          int cx, int cy, bool mirror, Scene scene) {
    using namespace std;
    // Area average over the native image. Use the same input bytes on
    // every backend, including the fractional parts of edge pixels.
    const int size = (600 * px + 130) / 260;
    const double scale = 600.0 / size;
    const int left = cx - size/2, top = cy - size/2;
    for (int j = 0; j < size; ++j) {
        const int y = top+j;
        if (y < 0 || y >= h) continue;
        const double begin = j*scale, end = min(600., (j+1)*scale);
        for (int i = 0; i < size; ++i) {
            const int x = left + (mirror ? size-1-i : i);
            if (x < 0 || x >= w) continue;
            double sums[3] = {};
            const double a = i*scale, b = min(600., (i+1)*scale);
            for (int v = int(begin); v < end; ++v) {
                const double dy = min(end,v+1.) - max(begin,double(v));
                for (int u = int(a); u < b; ++u) {
                    const double weight = dy * (min(b,u+1.) - max(a,double(u)));
                    const auto* src = seed + 4*(v*600+u);
                    for (int c = 0; c < 3; ++c) sums[c] += src[c]*weight;
                }
            }
            auto* pixel = dst+y*stride+4*x;
            for (int c = 0; c < 3; ++c) {
                double value = sums[c] / (scale * scale);
                if (scene == DIM) value *= .55;
                if (scene == GLARE) value = value * .8 + 78;
                if (scene == DARK) value *= .08;
                if (scene == OCCLUDED && y >= cy && y <= cy+px/2 && std::abs(x-cx) < px/2)
                    value = 130;
                pixel[c] = uint8_t(clamp(value+0.5,0.,255.));
            }
            pixel[3] = 255;
        }
    }
    if (scene == BLUR) {
        const int radius = max(3,px/12);
        vector<uint8_t> row(size*4);
        for (int j = max(top,0); j < min(h,top+size); ++j) {
            const int start = max(0,left), count = min(w,left+size)-start;
            if (count <= 0) continue;
            auto* line = dst+stride*j+4*start;
            memcpy(row.data(),line,count*4);
            for (int n = radius; n < count-radius; ++n) for (int c = 0; c < 3; ++c) {
                int sum = 0;
                for (int k = -radius; k <= radius; ++k) sum += row[(n+k)*4+c];
                line[n*4+c] = uint8_t(sum/(2*radius+1));
            }
        }
    }
}
} // namespace

int renderRange(const uint8_t* seed, size_t seedBytes, uint8_t* pixels, size_t bytes,
                int width, int height, int stride, int px, int index, Scene scene) {
    if (!seed || seedBytes != 600*600*4 || !pixels || width < 320 || height < 320 ||
        width > 4096 || height > 4096 || stride < width*4 || stride > 32768 ||
        bytes < size_t(height)*stride || px < 15 || px > 280 || index < 0 ||
        index > 100000 || scene < STANDARD || scene > WALK) return 0;
    // Opaque neutral wall, plus an unaltered scaled crop (or negative control).
    for (int y = 0; y < height; ++y) {
        auto* line = pixels+y*stride;
        if (y) std::memcpy(line,pixels,4*width);
        else for (int x = 0; x < width; ++x) {
            std::memset(line+4*x,196,3);
            line[4*x+3] = 255;
        }
    }
    if (scene == EMPTY) return 1;
    const int tick = index/2;
    int x = width/2 + (tick%5-2)*width/11 + (tick%7-3);
    int y = height/2 + (tick%6-3)*height/14 + (tick%5-2);
    if (scene == TWO) x = width/4;
    if (scene == CLIPPED) x = px/6;
    if (scene == WALK) {
        x = width/3 + (index%60)*width/180;
        y = height/2 + int(4*std::sin(index*0.5));
    }
    const bool mirror = scene != WALK && (index%2 == 1);
    draw(seed,pixels,width,height,stride,px,x,y,mirror,scene);
    if (scene == TWO) draw(seed,pixels,width,height,stride,px,3*width/4,y,!mirror,scene);
    return 1;
}
