// The drawing calls of View/Platform.cs (IGpu) in WebGL 2. View/GlGpu.cs is the same thing for desktop and Android:
// change them together.
export function createGpu(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('This browser has no WebGL 2, which the game needs. Try a current version of Chrome, Edge, Firefox or Safari.');
  const header = '#version 300 es\nprecision highp float; precision highp int; precision mediump sampler2DArray; precision highp sampler2DShadow;\n';
  const names = ['aPos', 'aNormal', 'aUv', 'aColor', 'iPos', 'iScale', 'iTint'];
  const programs = [], meshes = [], skins = [];
  let texArray, people, font, shadow, shadowFbo, shadowSize, hudVao, hudBuffer, empty;
  const targets = new Map();
  let many = null, drawn = false;                // the picture with several samples a pixel, and whether it has been drawn into

  // Copies .NET memory out into one reusable buffer.
  let scratch = new Uint8Array(1 << 18);
  function bytes(view) {
    if (view.length > scratch.length) scratch = new Uint8Array(view.length * 2);
    const part = scratch.subarray(0, view.length);
    view.copyTo(part);
    return part;
  }
  function attribute(i, size, type, normalized, stride, offset, divisor) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, type, normalized, stride, offset);
    if (divisor) gl.vertexAttribDivisor(i, divisor);
  }
  function filter(target, ...pairs) { for (const [k, v] of pairs) gl.texParameteri(target, k, v); }

  function dye(texture, size, layers, rgba) {
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, size, size, layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba.slice());
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    filter(gl.TEXTURE_2D_ARRAY, [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]);
  }

  return {
    lost: () => gl.isContextLost(),
    program(vertex, fragment) {
      const p = gl.createProgram();
      for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const s = gl.createShader(kind);
        gl.shaderSource(s, header + text);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('Shader: ' + gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      names.forEach((n, i) => gl.bindAttribLocation(p, i, n));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Shader link: ' + gl.getProgramInfoLog(p));
      gl.useProgram(p);
      ['uTex', 'uFont', 'uShadow', 'uPeople', 'uA', 'uB', 'uC', 'uD', 'uE', 'uDepth'].forEach((n, i) => { const l = gl.getUniformLocation(p, n); if (l) gl.uniform1i(l, i); });
      programs.push({ p, u: gl.getUniformLocation(p, 'U') });
      return programs.length - 1;
    },
    mesh(vertices, indexes) {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const corners = gl.createBuffer(), order = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, corners);
      gl.bufferData(gl.ARRAY_BUFFER, vertices.slice(), gl.STATIC_DRAW);
      attribute(0, 3, gl.FLOAT, false, 28, 0);
      attribute(1, 4, gl.BYTE, true, 28, 12);
      attribute(2, 2, gl.FLOAT, false, 28, 16);
      attribute(3, 4, gl.UNSIGNED_BYTE, true, 28, 24);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, order);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indexes.slice(), gl.STATIC_DRAW);
      const instances = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, instances);
      for (let k = 0; k < 3; k++) attribute(4 + k, 4, gl.FLOAT, false, 48, k * 16, 1);
      gl.bindVertexArray(null);
      meshes.push({ vao, instances, corners, order, count: indexes.length / 2 });
      return meshes.length - 1;
    },
    remesh(mesh, vertices, indexes) {
      const m = meshes[mesh];
      gl.bindVertexArray(m.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.corners);
      gl.bufferData(gl.ARRAY_BUFFER, vertices.slice(), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.order);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indexes.slice(), gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      m.count = indexes.length / 2;
    },
    skin(size, rgba, old) {
      if (!old) old = skins.push(gl.createTexture());
      gl.activeTexture(gl.TEXTURE0);
      dye(skins[old - 1], size, 1, rgba);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      return old;
    },
    wear(skin) {
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, skin ? skins[skin - 1] : people);
      gl.activeTexture(gl.TEXTURE0);
    },
    textures(size, layers, rgba, fontW, fontH, fontRg) {
      texArray = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texArray);
      gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, size, size, layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba.slice());
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      filter(gl.TEXTURE_2D_ARRAY, [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]);

      font = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, font);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, fontW, fontH, 0, gl.RG, gl.UNSIGNED_BYTE, fontRg.slice());
      gl.generateMipmap(gl.TEXTURE_2D);
      filter(gl.TEXTURE_2D, [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]);

      empty = gl.createVertexArray();
      hudVao = gl.createVertexArray();
      gl.bindVertexArray(hudVao);
      hudBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, hudBuffer);
      attribute(0, 4, gl.FLOAT, false, 36, 0);
      attribute(1, 4, gl.FLOAT, false, 36, 16);
      attribute(2, 1, gl.FLOAT, false, 36, 32);
      gl.bindVertexArray(null);
    },
    target(id, w, h, depth, fine, samples) {
      gl.activeTexture(gl.TEXTURE0);
      const t = targets.get(id) ?? { fbo: gl.createFramebuffer(), colour: gl.createTexture(), depth: null };
      gl.bindTexture(gl.TEXTURE_2D, t.colour);
      if (fine) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB10_A2, w, h, 0, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      filter(gl.TEXTURE_2D, [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.colour, 0);
      if (depth) {
        t.depth ??= gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t.depth);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
        filter(gl.TEXTURE_2D, [gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t.depth, 0);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      targets.set(id, t);
      if (!depth) return;
      if (samples < 2) { if (many?.id === id) many.id = -1; return; }
      many ??= { fbo: gl.createFramebuffer(), colour: gl.createRenderbuffer(), depth: gl.createRenderbuffer() };
      const n = Math.min(samples, gl.getParameter(gl.MAX_SAMPLES));
      gl.bindRenderbuffer(gl.RENDERBUFFER, many.colour);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, fine ? gl.RGB10_A2 : gl.RGBA8, w, h);
      gl.bindRenderbuffer(gl.RENDERBUFFER, many.depth);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.DEPTH_COMPONENT24, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, many.fbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, many.colour);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, many.depth);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      Object.assign(many, { id, w, h });
    },
    pass(program, uniforms, into, w, h, a, b, c, d, e, depth) {
      if (drawn) {
        // The samples of each pixel are worked out into one before anything reads the picture.
        drawn = false;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, many.fbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets.get(many.id).fbo);
        gl.blitFramebuffer(0, 0, many.w, many.h, 0, 0, many.w, many.h, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      }
      [a, b, c, d, e].forEach((from, i) => { gl.activeTexture(gl.TEXTURE4 + i); gl.bindTexture(gl.TEXTURE_2D, from < 0 ? null : targets.get(from).colour); });
      gl.activeTexture(gl.TEXTURE9);
      gl.bindTexture(gl.TEXTURE_2D, depth < 0 ? null : targets.get(depth).depth);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, into < 0 ? null : targets.get(into).fbo);
      gl.viewport(0, 0, w, h);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.depthMask(false);
      this.use(program, uniforms);
      gl.bindVertexArray(empty);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      gl.enable(gl.CULL_FACE);
    },
    shadow(size) {
      const first = !shadow;
      if (!first && size === shadowSize) return;
      shadowSize = size;
      shadow ??= gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, shadow);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      if (!first) return;
      filter(gl.TEXTURE_2D, [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]);
      shadowFbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadow, 0);
      gl.drawBuffers([gl.NONE]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
    people(size, layers, rgba) {
      dye(people = gl.createTexture(), size, layers, rgba);
    },
    beginShadow() {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
      gl.viewport(0, 0, shadowSize, shadowSize);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.depthMask(true);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(2.2, 5);
      gl.clear(gl.DEPTH_BUFFER_BIT);
    },
    beginScene(target, width, height) {
      gl.disable(gl.POLYGON_OFFSET_FILL);
      for (let k = 4; k < 10; k++) { gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, null); }
      drawn = target >= 0 && many?.id === target;
      gl.bindFramebuffer(gl.FRAMEBUFFER, target < 0 ? null : drawn ? many.fbo : targets.get(target).fbo);
      gl.viewport(0, 0, width, height);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.enable(gl.CULL_FACE);
      gl.depthMask(true);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(.62, .74, .86, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texArray);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, font);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, shadow);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, people);
      gl.activeTexture(gl.TEXTURE0);
    },
    use(program, uniforms) {
      const { p, u } = programs[program];
      gl.useProgram(p);
      const b = bytes(uniforms);
      gl.uniform4fv(u, new Float32Array(b.buffer, 0, b.length / 4));
    },
    state(blend, depthTest, depthWrite) {
      blend ? gl.enable(gl.BLEND) : gl.disable(gl.BLEND);
      depthTest ? gl.enable(gl.DEPTH_TEST) : gl.disable(gl.DEPTH_TEST);
      gl.depthMask(depthWrite);
    },
    draw(mesh, instances, count) {
      const m = meshes[mesh];
      gl.bindBuffer(gl.ARRAY_BUFFER, m.instances);
      gl.bufferData(gl.ARRAY_BUFFER, bytes(instances), gl.STREAM_DRAW);
      gl.bindVertexArray(m.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0, count);
      gl.bindVertexArray(null);
    },
    drawHud(corners, count) {
      gl.disable(gl.CULL_FACE);
      gl.bindBuffer(gl.ARRAY_BUFFER, hudBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, bytes(corners), gl.STREAM_DRAW);
      gl.bindVertexArray(hudVao);
      gl.drawArrays(gl.TRIANGLES, 0, count);
      gl.bindVertexArray(null);
      gl.enable(gl.CULL_FACE);
    },
  };
}
