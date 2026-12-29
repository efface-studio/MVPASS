#pragma once
// Test-only CPU rasterizer. Camera looks down -Z. Keep camera-space depth in metres.
// No photographs, detector boxes or landmarks participate in projection.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

namespace heads {
using std::clamp;
using std::max;
using std::min;
struct V {
    float x, y, z;
    V operator+(V p) const { return {x + p.x, y + p.y, z + p.z}; }
    V operator-(V p) const { return {x - p.x, y - p.y, z - p.z}; }
    V operator*(float t) const { return {x * t, y * t, z * t}; }
    float dot(V p) const { return x * p.x + y * p.y + z * p.z; }
    V cross(V p) const { return {y * p.z - z * p.y, z * p.x - x * p.z, x * p.y - y * p.x}; }
    V unit() const { return *this * (1 / std::sqrt(max(dot(*this), 1e-24f))); }
};
struct RGBA {
    uint8_t r, g, b, a;
};
struct Point {
    float u, v;
};
struct Face {
    int a, b, c;
};
enum Material { Skin, Eye, Teeth, Brow, Lash, Hair, Cloth, Frame };
struct Object {
    int kind, n, faces, w, h;
    const V *xyz;
    const Face *triangles;
    const Point *uv;
    const RGBA *texture;

    bool sample(float u, float v, V &out, float gate) const {
        float x = clamp(u * w - .5f, 0.f, float(w - 1)), y = clamp(v * h - .5f, 0.f, float(h - 1));
        int i = int(x), j = int(y), k = min(w - 1, i + 1), l = min(h - 1, j + 1);
        x -= i;
        y -= j;
        const auto &a = texture[j * w + i], &b = texture[j * w + k], &c = texture[l * w + i],
                   &d = texture[l * w + k];
        auto mix = [&](int p, int q, int r, int s) {
            return ((1 - y) * ((1 - x) * p + x * q) + y * ((1 - x) * r + x * s)) * (1.f / 255.f);
        };
        if (mix(a.a, b.a, c.a, d.a) < gate)
            return false;
        out = {mix(a.r, b.r, c.r, d.r), mix(a.g, b.g, c.g, d.g), mix(a.b, b.b, c.b, d.b)};
        return true;
    }
};

constexpr int SIDE = 512;
struct Light {
    V dir, right, up;
    std::vector<float> map;
    explicit Light(V key)
        : dir(key.unit()), right(V{0, 1, 0}.cross(dir).unit()), up(dir.cross(right)),
          map(SIDE * SIDE, -10.f) {}
    V project(V v) const {
        return {SIDE * (.5f + 2.05f * right.dot(v)), SIDE * (.5f + 2.05f * up.dot(v)), v.dot(dir)};
    }
    float visibility(V pos) const {
        V q = project(pos);
        int x = int(q.x), y = int(q.y);
        if (x < 5 || x >= SIDE - 5 || y < 5 || y >= SIDE - 5)
            return 1;
        float sum = 0;
        for (int j = -4; j <= 4; j += 2)
            for (int i = -4; i <= 4; i += 2)
                sum += clamp((q.z + .004f - map[(y + j) * SIDE + x + i]) * 260.f, 0.f, 1.f);
        return sum * .04f;
    }
};

struct Camera {
    int width, height;
    float cx, cy, focal, distance, exposure, fill, x, y;
    V project(V p) const {
        float inv = 1 / (distance - p.z);
        return {cx + focal * (p.x + x) * inv, cy - focal * (p.y + y) * inv, inv};
    }
};

inline uint8_t encode(float value) {
    return uint8_t(clamp(255.f * std::sqrt(max(0.f, value)) + .5f, 0.f, 255.f));
}

inline RGBA shade(int type, V tex, V pos, V normal, const Light &light, const Camera &cam) {
    V view = (V{-cam.x, -cam.y, cam.distance} - pos).unit();
    if (normal.dot(view) < 0)
        normal = normal * (-1);
    const bool skin = type == Skin, hair = type == Hair;
    float lambert = normal.dot(light.dir);
    float diff = max(0.f, (lambert + (skin ? .25f : 0.f)) / (skin ? 1.25f : 1.f));
    float key = diff * (.14f + .86f * light.visibility(pos));
    float fill = cam.fill * (.86f + .20f * normal.y + .15f * normal.z);
    if (type == Teeth)
        fill *= .45f;
    if (hair)
        fill *= .65f;
    float rim = std::pow(1.f - clamp(normal.dot(view), 0.f, 1.f), 3.f) *
                max(0.f, .7f * normal.x + .3f * normal.y);
    float gloss = clamp((light.dir + view).unit().dot(normal), 0.f, 1.f);
    float spec = 0;
    if (type == Eye) {
        float luma = tex.x * .22f + tex.y * .68f + tex.z * .1f;
        tex = tex * .48f + V{luma, luma, luma} * .52f;
        spec = .95f * std::pow(gloss, 130.f);
    }
    if (skin)
        spec = .029f * std::pow(gloss, 38.f);
    if (hair || type == Frame)
        spec = .044f * std::pow(gloss, 16.f);
    float shine = spec * key + rim * (hair ? .21f : .08f);
    return {encode(cam.exposure * (tex.x * tex.x * (.95f * fill + .88f * key) + shine)),
            encode(cam.exposure * (tex.y * tex.y * (fill + .82f * key) + shine)),
            encode(cam.exposure * (tex.z * tex.z * (1.07f * fill + .76f * key) + shine)), 255};
}

} // namespace heads
