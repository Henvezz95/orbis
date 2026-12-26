// =========================================================================
// THE GLOBE IN MOTION — drawn by the graphics chip (WebGL)
//     The shapes are cut into triangles and uploaded once per map; turning or zooming the
//     globe then only sends its new position, so it stays smooth with 700 regions on a
//     tablet. As soon as it stops, 07_globe_canvas.js draws the final, sharper picture; it
//     also draws the moving globe where WebGL is missing or not ready yet.
// =========================================================================
const EARCUT_URL = "https://cdn.jsdelivr.net/npm/earcut@3.0.1/src/earcut.js"; // cuts polygons into triangles
const LARGEST_TRIANGLE = 8 * DEG; // larger ones would cut through the sphere
const glCanvas = byId("globe-moving");
let globeGl = null; // set by startWebGl()

// ---- From shapes to triangles: x, y, z and the number of the shape for every corner ----
function trianglesOf(shape, index, earcut, out) {
  const { cap } = shape;
  const [ex, ey] = normalize3([-cap.y, cap.x, 0]);
  const [nx, ny, nz] = [-cap.z * ey, cap.z * ex, cap.x * ey - cap.y * ex];
  shape.polygons.forEach(rings => {
    // Flattened around the middle of the shape, only to find the triangles
    const flat = [];
    const points = [];
    const holes = [];
    rings.forEach((ring, r) => {
      if (r) holes.push(points.length);
      for (let i = 0; i < ring.length - 3; i += 3) { // the last point repeats the first
        const p = [ring[i], ring[i + 1], ring[i + 2]];
        const spread = Math.sqrt(2 / Math.max(1e-6, 1 + p[0] * cap.x + p[1] * cap.y + p[2] * cap.z));
        points.push(p);
        flat.push(spread * (p[0] * ex + p[1] * ey), spread * (p[0] * nx + p[1] * ny + p[2] * nz));
      }
    });
    const corners = earcut(flat, holes);
    for (let i = 0; i < corners.length; i += 3) addTriangle(points[corners[i]], points[corners[i + 1]], points[corners[i + 2]], index, out);
  });
}

function addTriangle(a, b, c, index, out) {
  const angle = (p, q) => Math.acos(Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]));
  const sides = [[angle(a, b), a, b, c], [angle(b, c), b, c, a], [angle(c, a), c, a, b]];
  const [length, p, q, r] = sides.reduce((x, y) => (y[0] > x[0] ? y : x));
  if (length > LARGEST_TRIANGLE) {
    const middle = normalize3([p[0] + q[0], p[1] + q[1], p[2] + q[2]]);
    addTriangle(p, middle, r, index, out);
    addTriangle(middle, q, r, index, out);
    return;
  }
  [a, b, c].forEach(d => out.push(d[0], d[1], d[2], index));
}

// Pairs of points: every piece of the lines
function segmentsOf(list) {
  const out = [];
  list.forEach(({ lines }) => lines.forEach(line => {
    for (let i = 3; i < line.length; i += 3) out.push(line[i - 3], line[i - 2], line[i - 1], line[i], line[i + 1], line[i + 2]);
  }));
  return out;
}

// Prepared in small steps, so the page keeps responding
async function prepareMesh(map, earcut) {
  let since = performance.now();
  const pause = async () => {
    if (performance.now() - since < 7) return;
    await new Promise(resolve => { setTimeout(resolve, 0); });
    since = performance.now();
  };
  const shapes = [...map.others, ...map.places, ...map.striped];
  const triangles = [];
  for (let i = 0; i < shapes.length; i++) {
    trianglesOf(shapes[i], i, earcut, triangles);
    await pause();
  }
  const lines = [];
  for (const { parts, color, width, dash } of map.lines) {
    // In motion, a fainter line stands in for a dashed one
    lines.push({ points: Float32Array.from(segmentsOf(parts)), color: dash ? d3.color(color).copy({ opacity: 0.55 }).toString() : color, width });
    await pause();
  }
  const outlines = [];
  for (const shape of map.places) {
    shape.outlineAt = outlines.length / 6;
    segmentsOf([shape]).forEach(v => outlines.push(v));
    shape.outlineSize = outlines.length / 6 - shape.outlineAt;
    await pause();
  }
  return { shapes, triangles: Float32Array.from(triangles), lines, outlines: Float32Array.from(outlines) };
}

// ---- Programs of the graphics chip ----
const VIEW_GLSL = `#version 300 es
  precision highp float;
  uniform vec3 right, up, toward;  // axes of the view
  uniform vec3 globe;              // its centre and radius, in px
  uniform vec2 screen;             // size in px
  vec2 toScreen(vec3 p) { return vec2(globe.x + globe.z * dot(p, right), globe.y - globe.z * dot(p, up)); }
  vec4 position(vec2 px) { return vec4(px.x / screen.x * 2.0 - 1.0, 1.0 - px.y / screen.y * 2.0, 0.0, 1.0); }
`;
const HIDE_FAR_SIDE_GLSL = `#version 300 es
  precision highp float;
  flat in vec4 color;
  in float depth;
  out vec4 result;
  void main() {
    if (depth < 0.0) discard;
    result = vec4(color.rgb * color.a, color.a);
  }`;
const GLSL = {
  shapes: [`${VIEW_GLSL}
    in vec4 corner;                // x, y, z and the number of the shape
    uniform sampler2D colors;
    uniform sampler2D stripes;     // for every shape its middle, and 1 if it is striped
    flat out vec4 color;
    flat out vec3 anchor;
    out float depth;
    void main() {
      ivec2 shape = ivec2(int(corner.w), 0);
      depth = dot(corner.xyz, toward);
      gl_Position = position(toScreen(corner.xyz));
      // The chip cuts off everything below -1 here: the far side, exactly at the horizon. Its own way
      // of skipping triangles that face away also lost very thin ones, which can face anywhere.
      gl_Position.z = depth - 1.0;
      color = texelFetch(colors, shape, 0);
      vec4 middle = texelFetch(stripes, shape, 0);
      anchor = vec3(toScreen(middle.xyz), middle.w);
    }`, `#version 300 es
    precision highp float;
    uniform vec2 screen;
    uniform float resolution;
    flat in vec4 color;
    flat in vec3 anchor;
    in float depth;
    out vec4 result;
    void main() {
      if (depth < 0.0) discard;
      result = vec4(color.rgb * color.a, color.a);
      if (anchor.z < 0.5) return;
      // The same stripes as in drawStripes() (07_globe_canvas.js)
      vec2 px = vec2(gl_FragCoord.x / resolution, screen.y - gl_FragCoord.y / resolution) - anchor.xy;
      float along = mod(px.x + px.y, ${STRIPES.period.toFixed(1)});
      float outside = abs(along - ${(STRIPES.period / 2).toFixed(2)}) * 0.70711 - ${(STRIPES.width / 2).toFixed(2)};
      float a = ${STRIPES.alpha.toFixed(2)} * clamp(0.5 - outside * resolution, 0.0, 1.0);
      result = vec4(vec3(${STRIPES.color.map(v => (v / 255).toFixed(3)).join(", ")}) * a, a) + result * (1.0 - a);
    }`],
  lines: [`${VIEW_GLSL}
    in vec3 start, end;            // one piece of line, drawn as a thin rectangle
    uniform vec4 lineColor;
    uniform float width;
    flat out vec4 color;
    out float depth;
    void main() {
      vec2 a = toScreen(start), b = toScreen(end);
      vec2 along = length(b - a) > 0.0 ? normalize(b - a) : vec2(1.0, 0.0);
      float side = (gl_VertexID & 1) == 0 ? -0.5 : 0.5;
      float far = gl_VertexID < 2 ? 0.0 : 1.0;
      gl_Position = position(mix(a, b, far) + width * (side * vec2(-along.y, along.x) + 0.3 * (2.0 * far - 1.0) * along));
      depth = dot(mix(start, end, far), toward);
      color = lineColor;
    }`, HIDE_FAR_SIDE_GLSL],
  dots: [`${VIEW_GLSL}
    in vec3 center;
    in vec4 fill, border;          // from 0 to 1
    in vec2 size;                  // radius and width of the border, in px
    flat out vec4 fillColor, borderColor;
    flat out vec2 dotSize;
    out vec2 offset;
    out float depth;
    void main() {
      offset = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0) * (size.x + size.y + 1.0);
      gl_Position = position(toScreen(center) + offset);
      depth = dot(center, toward);
      fillColor = fill;
      borderColor = border;
      dotSize = size;
    }`, `#version 300 es
    precision highp float;
    uniform float resolution;
    flat in vec4 fillColor, borderColor;
    flat in vec2 dotSize;
    in vec2 offset;
    in float depth;
    out vec4 result;
    void main() {
      if (depth < 0.03) discard;
      float distance = length(offset);
      float edge = 0.5 / resolution;
      float inside = 1.0 - smoothstep(dotSize.x - dotSize.y * 0.5 - edge, dotSize.x - dotSize.y * 0.5 + edge, distance);
      float a = 1.0 - smoothstep(dotSize.x + dotSize.y * 0.5 - edge, dotSize.x + dotSize.y * 0.5 + edge, distance);
      result = vec4(mix(borderColor.rgb, fillColor.rgb, inside) * a, a);
    }`],
  ocean: [`${VIEW_GLSL}
    out vec2 px;
    void main() {
      vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
      px = globe.xy + corner * (globe.z + 3.0);
      gl_Position = position(px);
    }`, `#version 300 es
    precision highp float;
    in vec2 px;
    uniform vec3 globe;
    uniform float resolution;
    uniform bool isRim;
    uniform vec3 rim, sea0, sea1, sea2;
    out vec4 result;
    void main() {
      float distance = length(px - globe.xy);
      float edge = 0.5 / resolution;
      if (isRim) {
        float a = 1.0 - smoothstep(1.0 - edge, 1.0 + edge, abs(distance - globe.z));
        result = vec4(rim * a, a);
        return;
      }
      float t = length(px - globe.xy + vec2(0.24, 0.32) * globe.z) / (1.36 * globe.z);
      vec3 sea = t < 0.75 ? mix(sea0, sea1, t / 0.75) : mix(sea1, sea2, min(1.0, (t - 0.75) / 0.25));
      float a = 1.0 - smoothstep(globe.z - edge, globe.z + edge, distance);
      result = vec4(sea * a, a);
    }`]
};

function buildProgram(gl, [vertexSource, fragmentSource]) {
  const program = gl.createProgram();
  [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]].forEach(([type, source]) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  });
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "WebGL program");
  const at = new Map();
  return {
    program,
    attribute: name => gl.getAttribLocation(program, name),
    uniform(name) {
      if (!at.has(name)) at.set(name, gl.getUniformLocation(program, name));
      return at.get(name);
    }
  };
}

// ---- The renderer: draw(map, view, resolution) returns false until the map is uploaded ----
function createGlobeGl(earcut) {
  const gl = glCanvas.getContext("webgl2", { antialias: true, alpha: true, powerPreference: "high-performance" });
  if (!gl) return null;
  const programs = Object.fromEntries(Object.entries(GLSL).map(([name, sources]) => [name, buildProgram(gl, sources)]));
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const uploaded = new Map(); // map -> buffers, or null while being prepared
  const rgba = new Map();     // CSS colour -> [r, g, b, a] from 0 to 255
  const numbersOf = color => {
    if (!rgba.has(color)) {
      const { r, g, b, opacity } = d3.rgb(color);
      rgba.set(color, [r || 0, g || 0, b || 0, opacity * 255]);
    }
    return rgba.get(color);
  };

  // Lines are kept as rectangles: four corners per piece, the same two points for each
  function lineBuffer(points) {
    const array = gl.createVertexArray();
    gl.bindVertexArray(array);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
    const pointAt = first => [["start", 0], ["end", 12]].forEach(([name, offset]) => {
      const attribute = programs.lines.attribute(name);
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, 3, gl.FLOAT, false, 24, first * 24 + offset);
      gl.vertexAttribDivisor(attribute, 1);
    });
    pointAt(0);
    return { array, buffer, pointAt, size: points.length / 6 };
  }

  function upload(mesh) {
    const array = gl.createVertexArray();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, mesh.triangles, gl.STATIC_DRAW);
    const corner = programs.shapes.attribute("corner");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 4, gl.FLOAT, false, 0, 0);
    const newTexture = () => {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      return texture;
    };
    const stripes = newTexture();
    const middles = Float32Array.from(mesh.shapes.flatMap(({ cap, claim }) => [cap.x, cap.y, cap.z, claim ? 1 : 0]));
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, mesh.shapes.length, 1, 0, gl.RGBA, gl.FLOAT, middles);
    return {
      shapes: mesh.shapes, array, corners: mesh.triangles.length / 4, texture: newTexture(), stripes, colors: new Uint8Array(mesh.shapes.length * 4),
      lines: mesh.lines.map(({ points, color, width }) => ({ ...lineBuffer(points), color, width })),
      outlines: lineBuffer(mesh.outlines)
    };
  }
  // Dots are few: all their numbers are sent again for every picture
  const DOT_PARTS = [["center", 3], ["fill", 4], ["border", 4], ["size", 2]];
  const DOT_NUMBERS = d3.sum(DOT_PARTS, ([, count]) => count);
  const dotArray = gl.createVertexArray();
  const dotBuffer = gl.createBuffer();
  gl.bindVertexArray(dotArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, dotBuffer);
  DOT_PARTS.reduce((offset, [name, count]) => {
    const attribute = programs.dots.attribute(name);
    gl.enableVertexAttribArray(attribute);
    gl.vertexAttribPointer(attribute, count, gl.FLOAT, false, DOT_NUMBERS * 4, offset);
    gl.vertexAttribDivisor(attribute, 1);
    return offset + count * 4;
  }, 0);
  const graticule = lineBuffer(Float32Array.from(segmentsOf(GRATICULE)));

  return {
    draw(map, view, resolution) {
      if (gl.isContextLost()) return false;
      this.prepare(map);
      const mesh = uploaded.get(map);
      if (!mesh) return false;

      const [width, height] = [Math.round(view.w * resolution), Math.round(view.h * resolution)];
      if (glCanvas.width !== width || glCanvas.height !== height) Object.assign(glCanvas, { width, height });
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const use = ({ program, uniform }) => {
        gl.useProgram(program);
        gl.uniform3fv(uniform("right"), view.right);
        gl.uniform3fv(uniform("up"), view.up);
        gl.uniform3fv(uniform("toward"), view.toward);
        gl.uniform3f(uniform("globe"), view.cx, view.cy, view.k);
        gl.uniform2f(uniform("screen"), view.w, view.h);
      };
      const drawLines = ({ array, size }, color, lineWidth) => {
        // Thinner than a pixel: one pixel, more transparent
        const shown = Math.max(lineWidth, 1 / resolution);
        const [r, g, b, a] = numbersOf(color);
        gl.uniform4f(programs.lines.uniform("lineColor"), r / 255, g / 255, b / 255, (a / 255) * (lineWidth / shown));
        gl.uniform1f(programs.lines.uniform("width"), shown);
        gl.bindVertexArray(array);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, size);
      };
      const drawOceanPart = isRim => {
        use(programs.ocean);
        gl.uniform1f(programs.ocean.uniform("resolution"), resolution);
        gl.uniform1i(programs.ocean.uniform("isRim"), isRim ? 1 : 0);
        Object.entries({ rim: "--border", sea0: "--ocean-0", sea1: "--ocean-1", sea2: "--ocean-2" }).forEach(([uniform, name]) => {
          gl.uniform3fv(programs.ocean.uniform(uniform), numbersOf(themeColor(name)).slice(0, 3).map(v => v / 255));
        });
        gl.bindVertexArray(null);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      };

      drawOceanPart(false);
      use(programs.lines);
      drawLines(graticule, faintGraticule(), 0.6);

      use(programs.shapes);
      mesh.shapes.forEach((shape, i) => mesh.colors.set(numbersOf(shape.fill || "transparent"), i * 4));
      gl.uniform1f(programs.shapes.uniform("resolution"), resolution);
      gl.uniform1i(programs.shapes.uniform("stripes"), 1);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, mesh.stripes);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, mesh.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, mesh.shapes.length, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, mesh.colors);
      gl.bindVertexArray(mesh.array);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.corners);

      use(programs.lines);
      mesh.lines.forEach(line => drawLines(line, line.color, line.width));
      map.places.filter(shape => shape.outline).forEach(shape => {
        gl.bindVertexArray(mesh.outlines.array);
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.outlines.buffer);
        mesh.outlines.pointAt(shape.outlineAt);
        drawLines({ array: mesh.outlines.array, size: shape.outlineSize }, shape.outline, 1.6);
      });
      if (map.dots.length) {
        const share = color => numbersOf(color).map(v => v / 255);
        const numbers = map.dots.flatMap(({ at, fill, outline }) => [
          ...at, ...share(fill), ...share(outline || DOT_BORDER.color),
          dotRadius(view.k) + (outline ? 1 : 0), outline ? 2 : DOT_BORDER.width
        ]);
        use(programs.dots);
        gl.uniform1f(programs.dots.uniform("resolution"), resolution);
        gl.bindVertexArray(dotArray);
        gl.bindBuffer(gl.ARRAY_BUFFER, dotBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from(numbers), gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, map.dots.length);
      }
      drawOceanPart(true);
      return true;
    },
    prepare(map) {
      if (uploaded.has(map)) return;
      uploaded.set(map, null);
      prepareMesh(map, earcut).then(mesh => {
        uploaded.set(map, upload(mesh));
        // The first picture takes the longest: draw it now, unseen
        if (map === currentMap() && !isGlShown) this.draw(map, currentView(), motionResolution());
      });
    }
  };
}

// After the first picture is on screen. Without it, the canvas draws everything.
async function startWebGl() {
  try {
    const { default: earcut } = await import(EARCUT_URL);
    const start = () => {
      globeGl = createGlobeGl(earcut);
      if (globeGl) globeGl.prepare(currentMap());
    };
    start();
    glCanvas.addEventListener("webglcontextlost", event => {
      event.preventDefault(); // asks for it back
      globeGl = null;
    });
    glCanvas.addEventListener("webglcontextrestored", start);
  } catch (_) {
    globeGl = null;
  }
}
