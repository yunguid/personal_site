/**
 * WebGL Framebuffer utilities
 */

function isRenderFormatSupported(gl, texFormat) {
  const texture = createTexture(gl, 4, 4, texFormat);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.deleteFramebuffer(fbo);
  gl.deleteTexture(texture);
  return status === gl.FRAMEBUFFER_COMPLETE;
}

// Half-float render targets need one of these extensions in WebGL2. Linear
// filtering of 16F textures is core, so no filtering extension is required.
// EXT_color_buffer_half_float only guarantees RGBA16F FBO renderability, so
// probe RG16F/R16F and fall back to RGBA16F when needed.
export function getRenderFormats(gl) {
  const renderable = gl.getExtension('EXT_color_buffer_float')
    || gl.getExtension('EXT_color_buffer_half_float');
  if (!renderable) return null;

  const rgba16f = { internalFormat: gl.RGBA16F, format: gl.RGBA };
  const rg16f = { internalFormat: gl.RG16F, format: gl.RG };
  const r16f = { internalFormat: gl.R16F, format: gl.RED };

  let rgbaSupported = null;
  const supportsRGBA = () => {
    if (rgbaSupported === null) {
      rgbaSupported = isRenderFormatSupported(gl, rgba16f);
    }
    return rgbaSupported;
  };

  const vector = isRenderFormatSupported(gl, rg16f)
    ? rg16f
    : (supportsRGBA() ? rgba16f : null);
  if (!vector) return null;

  const scalar = isRenderFormatSupported(gl, r16f)
    ? r16f
    : (supportsRGBA() ? rgba16f : null);
  if (!scalar) return null;

  return { vector, scalar };
}

export function createTexture(gl, width, height, texFormat) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, texFormat.internalFormat, width, height, 0, texFormat.format, gl.HALF_FLOAT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

export function createFBO(gl, width, height, texFormat) {
  const texture = createTexture(gl, width, height, texFormat);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  return {
    fbo,
    texture,
    width,
    height,
    attach: (id) => {
      gl.activeTexture(gl.TEXTURE0 + id);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    }
  };
}

export function createDoubleFBO(gl, width, height, texFormat) {
  const fbo1 = createFBO(gl, width, height, texFormat);
  const fbo2 = createFBO(gl, width, height, texFormat);
  return {
    width,
    height,
    read: fbo1,
    write: fbo2,
    swap() {
      const temp = this.read;
      this.read = this.write;
      this.write = temp;
    }
  };
}

export function disposeFBO(gl, target) {
  gl.deleteFramebuffer(target.fbo);
  gl.deleteTexture(target.texture);
}

export function disposeDoubleFBO(gl, target) {
  disposeFBO(gl, target.read);
  disposeFBO(gl, target.write);
}
