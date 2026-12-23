#pragma once
#include "Range.hpp"
#include <algorithm>
#include <cmath>

namespace mv {
inline float distance(Point a, Point b) { return std::hypot(a.x-b.x,a.y-b.y); }

inline bool inside(Frame frame, Point p) {
    return p.x >= 0 && p.y >= 0 && p.x < frame.width-1 && p.y < frame.height-1;
}

struct Colour { float b,g,r; };
inline Colour sample(Frame frame, Point p) {
    if (!inside(frame,p)) return {};
    const int x = int(p.x), y = int(p.y);
    float u = p.x-x, v = p.y-y;
    auto* base = frame.bgra + frame.stride*y + 4*x;
    auto channel = [&](int c) {
        return (1-v)*((1-u)*base[c] + u*base[c+4]) +
            v*((1-u)*base[c+frame.stride] + u*base[c+frame.stride+4]);
    };
    return {channel(0),channel(1),channel(2)};
}

// A single scale on both axes. Padding in the detector input is never
// mistaken for measured samples by the alignment / quality gates.
struct View {
    float left, top, step;

    Point source(float x, float y) const {
        return {left+(x+.5f)*step-.5f,top+(y+.5f)*step-.5f};
    }
    static View around(Point centre, float side, int out) {
        return {centre.x - side/2,centre.y - side/2,side/out};
    }
    static View overview(Frame f) {
        return around({f.width/2.f,f.height/2.f},float(std::max(f.width,f.height)),640);
    }
};

inline float overlap(const Face& a, const Face& b) {
    const auto axis = [](float pos, float len, float next, float other) {
        return std::max(0.f,std::min(pos+len/2,next+other/2)-std::max(pos-len/2,next-other/2));
    };
    float area = axis(a.centre.x,a.width,b.centre.x,b.width) *
                 axis(a.centre.y,a.height,b.centre.y,b.height);
    return area / (a.width*a.height + b.width*b.height - area);
}
} // namespace mv
