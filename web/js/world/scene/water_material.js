/**
 * Water texture coordinates from the world position, so the pattern continues
 * across tiles and does not turn with the tile rotation.
 */
export function worldSpaceWater(source) {
  const material = source.clone();
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      #ifdef USE_MAP
        vec4 waterPos = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          waterPos = instanceMatrix * waterPos; // includes the model's own transform
        #endif
        vMapUv = (modelMatrix * waterPos).xz / 3.2;
      #endif`);
  };
  material.customProgramCacheKey = () => 'world-water';
  return material;
}
