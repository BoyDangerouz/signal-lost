

const VERTEX_SHADER_SRC = `
attribute vec3 a_position;
attribute vec3 a_normal;
attribute vec2 a_texCoord;

uniform mat4 u_model;
uniform mat4 u_view;
uniform mat4 u_projection;

varying vec3 v_worldPos;
varying vec3 v_normal;
varying vec2 v_texCoord;

void main() {
  vec4 worldPos = u_model * vec4(a_position, 1.0);
  v_worldPos    = worldPos.xyz;
  v_normal      = normalize(mat3(u_model) * a_normal);
  v_texCoord    = a_texCoord;
  gl_Position   = u_projection * u_view * worldPos;
}
`;

const FRAGMENT_SHADER_SRC = `
precision mediump float;

varying vec3 v_worldPos;
varying vec3 v_normal;
varying vec2 v_texCoord;

uniform sampler2D u_texture;
uniform vec3  u_camPos;
uniform vec3  u_lightDir;
uniform float u_time;

uniform float u_flicker;  // 0 = stable torch, 1 = heavy stutter
uniform vec3  u_emissive; // additive glow (used for exit door)
uniform float u_battery;  // 0-1, dims the torch as battery dies

const vec3  FOG_COLOR   = vec3(0.0, 0.0, 0.012);
const float FOG_DENSITY = 0.035;  // much lighter — see clearly down corridors
const float LIGHT_INNER = 0.70;   // very wide hot centre cone
const float LIGHT_OUTER = 0.40;   // wide soft edge — floods the corridor
const float MAX_DIST    = 30.0;   // torch reaches far wall easily
const vec3  LIGHT_COLOR = vec3(1.0, 0.90, 0.75);

void main() {
  vec4 texColor = texture2D(u_texture, v_texCoord);


  vec3  toFrag      = normalize(v_worldPos - u_camPos);
  float spotDot     = dot(toFrag, normalize(u_lightDir));
  float spotInt     = smoothstep(LIGHT_OUTER, LIGHT_INNER, spotDot);

  float dist        = length(v_worldPos - u_camPos);
  float distFactor  = clamp(1.0 - dist / MAX_DIST, 0.0, 1.0);
  distFactor       *= distFactor;
  spotInt          *= distFactor;

  float n1 = fract(sin(u_time * 127.3)          * 43758.5);
  float n2 = fract(sin(u_time *  91.7 + 0.42)   * 12345.6);
  float n3 = fract(sin(u_time *  53.1 + 1.77)   *  9871.3);
  float flicker = u_flicker * (n1 * 0.5 + n2 * 0.3 + n3 * 0.2);
  spotInt *= max(0.02, 1.0 - flicker * 1.4);

  spotInt *= u_battery;

  vec3  norm = normalize(v_normal);
  float diff = max(dot(norm, -normalize(u_lightDir)), 0.0) * spotInt;

  vec3 ambient = vec3(0.12, 0.10, 0.13);
  vec3 lit     = texColor.rgb * (ambient + diff * LIGHT_COLOR);

  lit += u_emissive;

  float fogFactor = exp(-FOG_DENSITY * dist);
  vec3 final      = mix(FOG_COLOR, lit, clamp(fogFactor, 0.0, 1.0));

  gl_FragColor = vec4(final, texColor.a);
}
`;
