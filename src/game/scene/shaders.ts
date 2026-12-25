import * as THREE from 'three';

/**
 * Procedural anti-aliased blueprint floor shader: multi-scale grid lines, concentric coordinate
 * rings, central blueprint sheen and distance fade matching scene background.
 */
export function createGroundMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    toneMapped: false,
    depthWrite: true,
    uniforms: {
      uBaseColor: { value: new THREE.Color('#070b14') },
      uSheenColor: { value: new THREE.Color('#0e1e33') },
      uMinorColor: { value: new THREE.Color('#16324d') },
      uMajorColor: { value: new THREE.Color('#22597d') },
      uRingColor: { value: new THREE.Color('#1d6b7a') },
      uFadeDensity: { value: 0.0075 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBaseColor;
      uniform vec3 uSheenColor;
      uniform vec3 uMinorColor;
      uniform vec3 uMajorColor;
      uniform vec3 uRingColor;
      uniform float uFadeDensity;
      varying vec3 vWorldPos;

      float gridFactor(vec2 p, float spacing, float lineWidthPx) {
        vec2 q = p / spacing;
        vec2 fw = max(fwidth(q), vec2(1e-5));
        vec2 dist = abs(fract(q - 0.5) - 0.5) / fw;
        float d = min(dist.x, dist.y);
        return 1.0 - smoothstep(lineWidthPx - 0.5, lineWidthPx + 0.5, d);
      }

      void main() {
        vec2 xz = vWorldPos.xz;
        float camDist = length(vWorldPos - cameraPosition);
        float groundR = length(xz);

        float sheen = exp(-(groundR * groundR) / 18000.0);
        vec3 col = mix(uBaseColor, uSheenColor, sheen * 0.55);

        float fade = 1.0 - exp(-uFadeDensity * uFadeDensity * camDist * camDist);
        float vis = 1.0 - clamp(fade, 0.0, 1.0);

        float minor = gridFactor(xz, 2.0, 1.0);
        float major = gridFactor(xz, 10.0, 1.25);
        float superG = gridFactor(xz, 50.0, 1.6);

        // Concentric blueprint coordinate rings every 30 units
        float rw = abs(fract(groundR / 30.0 - 0.5) - 0.5) * 30.0 / max(fwidth(groundR), 1e-4);
        float ring = (1.0 - smoothstep(0.35, 1.25, rw)) * 0.5;

        col = mix(col, uMinorColor, minor * 0.42 * vis);
        col = mix(col, uMajorColor, major * 0.65 * vis);
        col = mix(col, uMajorColor, superG * 0.85 * vis);
        col = mix(col, uRingColor, ring * 0.35 * vis);

        col = mix(uBaseColor, col, vis);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

export interface FlowMaterialBundle {
  material: THREE.ShaderMaterial;
  uTime: { value: number };
  uFogDensity: { value: number };
}

/**
 * Single-draw-call flow ribbon material for ALL A->B and B->A lanes merged together.
 * Per-vertex attributes carry per-link flow color (aColor) and flow speed/alpha (aParam).
 * UV.x is pre-scaled by world arc length so stripe spacing & speed are uniform on all link lengths.
 * Stripes move toward increasing UV.x (i.e. along each lane curve's A->B or B->A travel direction).
 */
export function createFlowMaterial(): FlowMaterialBundle {
  const uTime = { value: 0 };
  const uFogDensity = { value: 0.0065 };
  const material = new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      uTime,
      uFogDensity,
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute vec2 aParam;
      varying vec2 vUv;
      varying vec3 vColor;
      varying vec2 vParam;
      varying float vDepth;
      void main() {
        vUv = uv;
        vColor = aColor;
        vParam = aParam;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFogDensity;
      varying vec2 vUv;
      varying vec3 vColor;
      varying vec2 vParam;
      varying float vDepth;

      void main() {
        float speed = vParam.x;
        float alpha = vParam.y;
        if (alpha < 0.004) discard;

        // Seamless sinusoidal light wave flowing along the curve (C-infinity smooth, zero wrap cut lines)
        float wave = 0.5 + 0.5 * sin(6.2831853 * (vUv.x - uTime * speed));
        float stream = 0.48 + 0.52 * wave;
        float fogFade = exp(-uFogDensity * uFogDensity * vDepth * vDepth);
        float a = clamp(alpha * stream * fogFade * 0.86, 0.0, 1.0);
        if (a < 0.003) discard;

        vec3 col = mix(vColor, vec3(1.0), wave * 0.1);
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }
    `,
  });
  return { material, uTime, uFogDensity };
}
