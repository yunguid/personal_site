#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uTexture;
uniform vec2 uTexelSize;
out vec4 FragColor;

// Interleaved Gradient Noise (Jimenez 2014) remapped to a symmetric triangular
// PDF on [-1, 1] so 8-bit quantization steps vanish without shimmering or grain.
float interleavedGradientNoise(vec2 p) {
    vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
    return fract(magic.z * fract(dot(p, magic.xy)));
}

float triangularDither(vec2 fragCoord) {
    float u = interleavedGradientNoise(fragCoord);
    float t = u * 2.0 - 1.0;
    return sign(t) * (1.0 - sqrt(max(0.0, 1.0 - abs(t))));
}

// Restrained nocturnal darkroom palette anchored to #00000d:
// midnight void -> deep indigo -> royal cobalt -> luminous ultramarine
// sapphire -> delicate pale silver-ice crest highlight at peak vortex density.
vec3 palette(float t) {
    const vec3 c0 = vec3(0.0000, 0.0000, 0.0510); // #00000d (--color-bg-page)
    const vec3 c1 = vec3(0.0200, 0.0580, 0.1850); // Midnight indigo
    const vec3 c2 = vec3(0.0720, 0.2000, 0.5050); // Deep royal cobalt
    const vec3 c3 = vec3(0.1850, 0.4250, 0.8550); // Luminous ultramarine sapphire
    const vec3 c4 = vec3(0.6600, 0.8050, 0.9700); // Delicate pale silver-ice crest

    vec3 col = mix(c0, c1, smoothstep(0.00, 0.26, t));
    col = mix(col, c2, smoothstep(0.20, 0.56, t));
    col = mix(col, c3, smoothstep(0.46, 0.82, t));
    col = mix(col, c4, smoothstep(0.72, 0.99, t));
    return col;
}

void main() {
    vec2 stepUv = uTexelSize * 1.5;
    float dC = max(texture(uTexture, vUv).x, 0.0);
    float dR = max(texture(uTexture, vUv + vec2(stepUv.x, 0.0)).x, 0.0);
    float dT = max(texture(uTexture, vUv + vec2(0.0, stepUv.y)).x, 0.0);

    // Gently dissolve the outer viewport border into #00000d so plumes never
    // flatten against a rectangular ceiling or wall seam.
    vec2 edgeDist = min(vUv, 1.0 - vUv);
    float edgeMask = smoothstep(0.0, 0.065, edgeDist.x) * smoothstep(0.0, 0.095, edgeDist.y);

    // 3-tap smoothing & forward difference saves 40% full-screen texture fetches
    // vs 5-tap central difference while keeping velvety silk relief.
    float density = (dC * 0.80 + (dR + dT) * 0.10) * edgeMask;

    // Asymptotic Beer-Lambert curve with gentle midtone S-curve: never hard-clips
    // into flat blobs or harsh interior ridges.
    float absorbed = 1.0 - exp(-density * 2.25);
    float tone = mix(absorbed, absorbed * absorbed * (3.0 - 2.0 * absorbed), 0.26);

    vec3 color = palette(tone);

    vec2 grad = vec2(dR - dC, dT - dC) * 1.85;
    vec3 normal = normalize(vec3(-grad * 1.25, 0.62));
    vec3 lightDir = normalize(vec3(0.32, 0.68, 0.66));
    float diff = clamp(dot(normal, lightDir), 0.0, 1.0);
    float spec = pow(diff, 7.0);
    float fluidMask = smoothstep(0.05, 0.45, tone) * edgeMask;

    color *= 1.0 + (diff - 0.64) * 0.13 * fluidMask;
    color += vec3(0.74, 0.87, 0.99) * spec * 0.10 * fluidMask * smoothstep(0.38, 0.90, tone);

    // Keep zero-density midnight exact (#00000d) and apply TPDF IGN dithering
    // across all tonal ramps to eliminate 8-bit dark-gradient banding.
    float ditherMask = smoothstep(0.0003, 0.005, density);
    color += (triangularDither(gl_FragCoord.xy) / 255.0) * ditherMask;

    FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
