#include "surface.h"
namespace {
using namespace heads;
template <bool shadow>
void draw(const Object &mesh, const Camera &cam, Light &light, RGBA *color, float *depth) {
    int width = shadow ? SIDE : cam.width, height = shadow ? SIDE : cam.height;
    std::vector<V> p(mesh.n), normal;
    for (int i = 0; i < mesh.n; ++i)
        p[i] = shadow ? light.project(mesh.xyz[i]) : cam.project(mesh.xyz[i]);
    if (!shadow) {
        normal.resize(mesh.n);
        for (int t = 0; t < mesh.faces; ++t) {
            auto [a, b, c] = mesh.triangles[t];
            V n = (mesh.xyz[b] - mesh.xyz[a]).cross(mesh.xyz[c] - mesh.xyz[a]);
            for (int i : {a, b, c})
                normal[i] = normal[i] + n;
        }
        for (auto &v : normal)
            v = v.unit();
    }
    for (int t = 0; t < mesh.faces; ++t) {
        auto [ia, ib, ic] = mesh.triangles[t];
        V a = p[ia], b = p[ib] - a, c = p[ic] - a;
        float determinant = b.x * c.y - b.y * c.x;
        if (std::abs(determinant) < 1e-7f)
            continue;
        float r = 1.f / determinant;
        int x0 = max(0, int(std::floor(a.x + min(0.f, min(b.x, c.x)))));
        int x1 = min(width - 1, int(a.x + max(0.f, max(b.x, c.x))));
        int y0 = max(0, int(std::floor(a.y + min(0.f, min(b.y, c.y)))));
        int y1 = min(height - 1, int(a.y + max(0.f, max(b.y, c.y))));
        for (int y = y0; y <= y1; ++y)
            for (int x = x0; x <= x1; ++x) {
                float dx = x + .5f - a.x, dy = y + .5f - a.y;
                float v = (dx * c.y - dy * c.x) * r, w = (dy * b.x - dx * b.y) * r, u = 1.f - v - w;
                if (min(u, min(v, w)) < -.00001f)
                    continue;
                int i = y * width + x;
                float z = a.z + v * b.z + w * c.z;
                if (shadow) {
                    if (z <= light.map[i])
                        continue;
                } else {
                    if (z <= 0 || 1.f / z >= depth[i])
                        continue;
                    // Perspective-correct interpolation for UV, position and normals.
                    u *= a.z / z;
                    v *= p[ib].z / z;
                    w *= p[ic].z / z;
                }
                auto uv = mesh.uv + 3 * t;
                V texture;
                constexpr float alpha[] = {.125f, .625f, .875f, .375f};
                float gate = mesh.kind == Eye ? .06f : alpha[(x % 2) + 2 * (y % 2)];
                if (!mesh.sample(u * uv[0].u + v * uv[1].u + w * uv[2].u,
                                 u * uv[0].v + v * uv[1].v + w * uv[2].v, texture, gate))
                    continue;
                if (shadow) {
                    light.map[i] = z;
                    continue;
                }
                V pos = mesh.xyz[ia] * u + mesh.xyz[ib] * v + mesh.xyz[ic] * w;
                V n = (normal[ia] * u + normal[ib] * v + normal[ic] * w).unit();
                color[i] = shade(mesh.kind, texture, pos, n, light, cam);
                depth[i] = 1.f / z;
            }
    }
}
} // namespace

extern "C" void render_heads(const Object *objects, int count, const Camera *camera, const V *direction,
                             RGBA *color, float *depth) {
    Light light(*direction);
    for (int i = 0; i < count; ++i)
        draw<true>(objects[i], *camera, light, color, depth);
    for (int i = 0; i < count; ++i)
        draw<false>(objects[i], *camera, light, color, depth);
}
