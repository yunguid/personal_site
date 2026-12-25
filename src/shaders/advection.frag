#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uVelocity;
uniform sampler2D uSource;
uniform vec2 uTexelSize;
uniform float dt;
uniform vec2 uDissipation;
out vec4 FragColor;

void main() {
    vec2 coord = vUv - dt * texture(uVelocity, vUv).xy * uTexelSize;
    vec4 source = texture(uSource, coord);
    FragColor = vec4(source.xy * uDissipation, source.zw);
}
