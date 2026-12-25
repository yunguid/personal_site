#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uTarget;
uniform float uAspectRatio;
uniform vec2 uPoint;
uniform vec2 uPrevPoint;
uniform vec3 uColor;
uniform float uRadius;
uniform vec2 uPoint2;
uniform vec2 uPrevPoint2;
uniform vec3 uColor2;
uniform float uRadius2;
uniform float uMaxDensity;
out vec4 FragColor;

float capsuleFalloff(vec2 uv, vec2 prevPt, vec2 pt, vec2 aspectScale, float radius) {
    vec2 pa = (uv - prevPt) * aspectScale;
    vec2 ba = (pt - prevPt) * aspectScale;
    float baDot = dot(ba, ba);
    float h = baDot > 1e-8 ? clamp(dot(pa, ba) / baDot, 0.0, 1.0) : 0.0;
    vec2 d = pa - ba * h;
    return exp(-dot(d, d) / radius);
}

void main() {
    vec2 aspectScale = uAspectRatio >= 1.0
        ? vec2(uAspectRatio, 1.0)
        : vec2(1.0, 1.0 / max(uAspectRatio, 0.001));

    vec3 splat = capsuleFalloff(vUv, uPrevPoint, uPoint, aspectScale, uRadius) * uColor;

    if (uRadius2 > 0.0) {
        splat += capsuleFalloff(vUv, uPrevPoint2, uPoint2, aspectScale, uRadius2) * uColor2;
    }

    vec3 base = texture(uTarget, vUv).xyz;

    if (uMaxDensity > 0.0) {
        float headroom = clamp(1.0 - max(base.x, 0.0) / uMaxDensity, 0.0, 1.0);
        FragColor = vec4(base.x + splat.x * headroom, 0.0, 0.0, 1.0);
    } else {
        vec2 vel = clamp(base.xy + splat.xy, vec2(-1200.0), vec2(1200.0));
        FragColor = vec4(vel, 0.0, 1.0);
    }
}
