#include <metal_stdlib>
using namespace metal;

// All dimensions in millimetres. Z is normal to the front glass.
constexpr sampler filmSampler(coord::normalized, address::clamp_to_edge, filter::linear, mip_filter::linear);
float rr(float2 p, float2 halfSize, float radius) {
    float2 q = abs(p) - halfSize + radius;
    return length(max(q, 0.f)) + min(0.f, max(q.x, q.y)) - radius;
}
float fillet(float a, float b, float radius) {
    float2 q = float2(a, b) + radius;
    return length(max(q, 0.f)) + min(0.f, max(q.x, q.y)) - radius;
}
float2 nearest(float2 a, float2 b) { return (a.x < b.x) ? a : b; }
float2 object(float3 p) {
    float outline = rr(p.xy, float2(82.,122.), 12.);
    float2 d = float2(fillet(outline, abs(p.z+.3)-4., .83), 1.);
    d = nearest(d,float2(fillet(outline+.68, abs(p.z-3.78)-.4,.36),2.));
    // Power and volume rockers with rounded ends.
    d = nearest(d, float2(fillet(rr(p.xz-float2(53.,-.17),float2(6.4,1.42),1.4),abs(p.y-122.)-.65,.32),3.));
    d = nearest(d, float2(fillet(rr(float2(abs(p.y-83.)-7.,p.z),float2(5.8,1.36),1.34),abs(p.x-82.)-.57,.23),3.));
    return d;
}
float3 normalAt(float3 p) {
    const float2 e = float2(.012,0.);
    return normalize(float3(object(p+e.xyy).x-object(p-e.xyy).x,object(p+e.yxy).x-object(p-e.yxy).x,object(p+e.yyx).x-object(p-e.yyx).x));
}
float band(float f, float w) { return exp2(-f*f/(w*w)); }
float noise(float2 a) {
    float3 s = fract(a.xyx*float3(.1031,.1030,.0973));
    s += dot(s,s.yzx+33.33);
    return fract((s.x+s.y)*s.z);
}
float3 booth(float3 dir, float spin) {
    float u = dir.x*.907+dir.y*.418;
    float v = -dir.x*.418+dir.y*.907;
    float3 c = float3(.045,.056,.074);
    c += float3(.28,.30,.32)*smoothstep(-.7,.26,v);
    c += float3(.48,.50,.53)*band(u-.57+spin*.33,.23);
    c += float3(.6,.6,.64)*band(v+.62,.08);
    c += float3(.9,.94,1.)*band(u+.75-spin,.035);
    c += float3(.35,.39,.49)*band(u+.654-spin,.026);
    c *= 1.-.86*smoothstep(.17,.21,v-.35*u)*(1.-smoothstep(.39,.51,v-.35*u));
    c += float3(1.1,1.1,1.06)*band(v-.72+.12*u,.078);
    return c;
}
float3 lens(float2 q, float2 view, float time, float pixel) {
    float r = length(q), theta = atan2(q.y,q.x);
    float x = q.x*.76 + q.y*.65, y = q.y*.76 - q.x*.65;
    float sun = time*12. - 1.33;
    float3 c = float3(.03,.037,.049) + .009*cos(670.*r)*saturate(1.-pixel*78.);
    // Polished edges, barrel, anti-reflective coatings and recessed aperture.
    float arc = pow(.5+.5*cos(2.*theta-1.5+sun*.68), 3.f);
    c += float3(.5,.56,.61)*band(r-.966,.009)*(.058+.75*arc);
    c += float3(.25,.29,.38)*band(r-.931,.024)*(.26+.74*arc);
    c += float3(.17,.19,.23)*band(r-.885,.005)*(.2+.8*arc);
    c += float3(.12,.135,.17)*band(r-.755,.008)*(.22+.76*arc);
    c += float3(.09,.10,.15)*band(r-.825,.017)*(.22+.76*arc);
    c += float3(.23,.27,.41)*band(r-.672,.009)*(.13+.85*arc);
    float2 a = q + view*.12;
    float ar = length(a), beta=atan2(a.y,a.x);
    float3 inner = mix(float3(.009,.015,.027),float3(.045,.064,.095),smoothstep(.09,.63,ar));
    float edge = .5+.5*cos(beta+sun*.55);
    inner += float3(.10,.13,.27) * band(ar-.587,.053)*edge;
    inner += float3(.14,.19,.4) * band(ar-.606,.006)*arc;
    inner += float3(.17,.31,.30) * band(ar-.472,.033)*pow(1.-edge,4.f);
    inner *= mix(.21,1.,smoothstep(.31,.338,ar));
    inner += float3(.16,.16,.32)*band(length(q-.07*view)-.335,.01)*(.12+arc*.88);
    inner += float3(.12,.24,.46)*band(length(q-.12*view)-.278,.033)*(.12+edge*.88);
    inner += float3(.12,.21,.62)*band(length(q-.36*view)-.20,.012)*(.06+edge*.28);
    // Reflections move on the different spherical surfaces at different rates.
    float strip = x-.28*sun-.19*y*y;
    inner += float3(.45,.58,.83)*band(strip,.084)*band(y-.29,.14);
    inner += float3(.68,.76,.95)*band(strip+.17,.018)*band(y-.29,.12);
    inner += float3(.1,.46,.7)*band(x-sun*.2+.245,.067)*band(y-.21,.27);
    inner += float3(.39,.55,.81)*band(x+.16*sun-.15,.12)*band(y+.373,.055);
    inner += float3(.73,.79,.91)*band(x+.15*sun-.08,.058)*band(y+.294,.014);
    inner += float3(.40,.30,.73)*band(x+.31*sun+.074,.033)*band(y+.08,.032);
    inner += float3(.16,.36,.49)*band(x-.07*sun-.022,.034)*band(y-.08,.024);
    c = mix(c, inner,1.-smoothstep(.646,.664,r));
    c += float3(.32,.36,.43)*band(x-sun*.57-.21*y*y,.13)*(.33+.62*y)*smoothstep(.13,.95,r);
    return max(c,0.f);
}
float ease(float t,float a,float b) { return smoothstep(a,b,t); }
float3 shade(float2 frag, float2 size, float t, texture2d<float> ready, texture2d<float> done) {
    float aspect = size.x/size.y;
    float portrait = 1.-step(1.01f, aspect);
    float2 uv = (frag - .5*size)/size.y;
    uv.y = -uv.y;
    float reveal = ease(t,.04,.35);
    float pan = ease(t,.249,.48);
    float unroll = ease(t,.458,.712);
    float confirm = ease(t,.691,.784);
    float stand = ease(t,.716,1.03);
    float center = ease(t,.733,1.03);
    float angle = -.23+.57*reveal-1.48*pan+1.30*unroll+.31*stand-.13*ease(t,.88,1.);
    float pitch = .18-.5*reveal+.69*pan-.46*unroll+.16*stand;
    float roll = -.12-.39*reveal+.88*pan-.57*unroll+.22*stand;
    float3 eye = float3(sin(angle)*cos(pitch),sin(pitch),cos(angle)*cos(pitch));
    float3 ax = float3(cos(angle),0.,-sin(angle));
    float3 ay = cross(eye,ax);
    float3 right = ax*cos(roll)+ay*sin(roll);
    float3 up = -ax*sin(roll)+ay*cos(roll);

    // A continuous macro to 70 mm product move, in local space.
    float h = exp(log(6.28)+.975*reveal+1.18*pan+.705*unroll+1.05*stand);
    h *= mix(1.f,1.36+.07*pan+.34*unroll-.15*stand,portrait);
    float3 target = float3(-60.*pan+60.*unroll,116.55 + 2.75*reveal-10.6*pan-95.35*unroll+6.6*confirm-19.95*stand,4.18);
    float distance = h*(1.69+.32*pan);
    float3 origin = target + eye*distance;
    // Offset the composition, not the body of the device.
    uv.x -= .191*aspect*center*(1.-portrait);
    uv.y += .105*center*portrait;
    float3 direction = normalize(-eye*distance + h*(uv.x*right + uv.y*up));
    float pixel = h/size.y;
    float paper = ease(t,.522,.84);
    float3 sky = mix(float3(.027,.032,.04)+float3(.043,.05,.064)*band(uv.y-.27,.48),
                     float3(.999-.026*band(uv.y+.27,.5)),paper);
    // Soft contact shadow below the floating tablet on the white cyclorama.
    sky -= float3(.164,.16,.15)*stand*band(uv.y+(122./h+.048),.046)*band(uv.x-.014,.218);
    sky -= .068*stand*band(uv.y+(122./h+.038),.010)*band(uv.x-.026,.134);
    float3 inverse = 1./direction;
    float3 sa = (-float3(83.,123.,4.4)-origin)*inverse;
    float3 sb = (float3(83.,123.,4.19)-origin)*inverse;
    float3 near3 = min(sa,sb), far3 = max(sa,sb);
    float farPlane = min(far3.x,min(far3.y,far3.z));
    float z = max(0.f,max(near3.x,max(near3.y,near3.z)));
    if (z >= farPlane) return sky;
    float3 p;
    float2 hit = 0.;
    for (int j=0;j<55;j++){
        p = origin+direction*z;
        hit = object(p);
        if (hit.x<max(.00065f,pixel*.012f)) break;
        z += hit.x;
        if (z > farPlane) return sky;
    }
    if (z>farPlane || hit.x>max(.001f,pixel*.02f)) return sky;
    float3 normal = (p.z>4.16 && rr(p.xy,float2(82.,122.),12.) < -1.2) ? float3(0,0,1) : normalAt(p);
    float3 reflected = reflect(direction,normal);
    float3 studio = booth(reflected,.71*sin(t*4.+1.2));
    float facing = saturate(-dot(direction,normal));
    float f = pow(1.-facing,5.f);
    float3 color;
    if (hit.y == 2.) {
        float2 glass = p.xy;
        float rim = rr(glass,float2(82.,122.),12.);
        float2 iris = (glass - float2(0.,116.55)) / 2.39;
        float3 black = float3(.014,.017,.024);
        float zF = pixel * z / distance;
        color = black + float3(.016,.018,.021)*smoothstep(-102.f,122.f,glass.y);
        if(length(iris)<1.01) color = lens(iris, direction.xy,t,zF/2.39);
        float2 halfScreen = float2(72.,111.3333);
        float border = rr(glass,halfScreen,4.6);
        if(border<0.) {
            float2 st = .5 + .5*float2(1.,-1.)*glass/halfScreen;
            float mip = max(0.f,log2(max(1.f,6.*zF)) - 1.);
            float3 a = ready.sample(filmSampler,st,level(mip)).rgb;
            float3 b = done.sample(filmSampler,st,level(mip)).rgb;
            float2 rel = (st-float2(.5,.365))*float2(1.,1.5463);
            float click = ease(t,.685,.764);
            float flush = ease(click,.18,.81);
            float ring = 1.-smoothstep(.001,.011,abs(length(rel)-(.082+click*.211)));
            color = mix(a,b,flush);
            color = mix(color,float3(.16,.66,.49),ring*sin(click*3.14159265)*.32);
            color *= (.985 + .012*glass.y/122.)*(1.-.24*f) * mix(float3(.975,.991,1.),float3(1.),facing);
        }
        float sweep = dot(reflected,float3(.822,.467,-.13)) - (.78-1.54*t);
        float light = band(sweep,.117)*.12 + band(sweep-.09,.027)*.085;
        float slope = smoothstep(.006,.009,-sweep-.212)*(1.-smoothstep(.22,.57,-sweep));
        float3 sheen = studio*(.072+f*.86) + float3(.93,.965,1.)*(light+.066*slope);
        color = mix(color,float3(1.),saturate(sheen));
        color += band(rim+.803,.043)*.074;
    } else {
        float3 silver = float3(.931,.947,.959);
        color = silver*(.24+.55*studio+.26*normal.y+.03*normal.x);
        float edge = smoothstep(2.93f,3.34f,p.z);
        color = mix(color,studio*1.03,edge);
        color *= 1.-.56*band(p.z+3.41,.055);
        color += .11*band(p.z-2.95,.034);
        if(hit.y==3.) color = color*.71 + .12;
        float2 seam = abs(p.xy) - float2(63.,101.);
        if ((abs(seam.x)<.53 && abs(p.y)>120.) || (abs(seam.y)<.45 && abs(p.x)>81.)) color *= .74;
        float grain = noise(floor(p.xy*350.)+p.z*80.)-.5;
        color += grain*.033;
    }
    return saturate(color);
}

kernel void studio(texture2d<float,access::write> output [[texture(0)]],
                   texture2d<float> ready [[texture(1)]], texture2d<float> done [[texture(2)]],
                   constant float2 &params [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    float2 size = float2(output.get_width(),output.get_height());
    uint samples = uint(params.y);
    float3 c = 0.;
    for(uint j=0;j<samples;j++) {
        float2 sub = samples==1 ? float2(.5) : fract(float2(.75487766,.56984029)*float(j) + .5);
        c += shade(float2(id)+sub,size,params.x,ready,done);
    }
    float dither = (noise(float2(id))-.5)*.0037;
    output.write(float4(c/float(samples)+dither,1.),id);
}
