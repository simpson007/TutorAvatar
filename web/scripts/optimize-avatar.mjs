import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { NodeIO } from '@gltf-transform/core'
import {
  EXTMeshoptCompression,
  EXTTextureWebP,
  KHRMeshQuantization,
} from '@gltf-transform/extensions'
import { meshopt, textureCompress } from '@gltf-transform/functions'
import { MeshoptEncoder } from 'meshoptimizer'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import sharp from 'sharp'

const input = new URL('../public/models/mpfb.glb', import.meta.url)
const output = new URL('../public/models/mpfb-optimized.glb', import.meta.url)
const reportPath = new URL('../../reports/webgl/assets.json', import.meta.url)
const before = new Uint8Array(await readFile(input))
const sourceHash = createHash('sha1')
  .update(
    Buffer.concat([Buffer.from('blob ' + before.byteLength + String.fromCharCode(0)), before]),
  )
  .digest('hex')
if (sourceHash !== 'cd2ebbe1fe8bcbf3d5b2dfbf1262a7f76814e68f') {
  throw new Error('Unexpected TalkingHead v1.8.2 CC0 source model: ' + sourceHash)
}
await MeshoptEncoder.ready
await MeshoptDecoder.ready
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
  .registerDependencies({
    'meshopt.encoder': MeshoptEncoder,
    'meshopt.decoder': MeshoptDecoder,
  })
const source = await io.readBinary(before)
const sourceRoot = source.getRoot()
const signatures = {
  meshNames: sourceRoot.listMeshes().map((mesh) => mesh.getName()),
  nodes: sourceRoot
    .listNodes()
    .map((node) => node.getName())
    .sort(),
  skinJoints: [
    ...new Set(
      sourceRoot.listSkins().map((skin) =>
        JSON.stringify(
          skin
            .listJoints()
            .map((joint) => joint.getName())
            .sort(),
        ),
      ),
    ),
  ].sort(),
  targets: sourceRoot
    .listMeshes()
    .map((mesh) => [
      mesh.getName(),
      ...mesh.listPrimitives().map((primitive) => primitive.listTargets().length),
    ]),
  targetNames: sourceRoot.listMeshes().map((mesh) => [
    mesh.getName(),
    ...mesh.listPrimitives().map((primitive) =>
      primitive
        .listTargets()
        .map((target) => target.getName())
        .sort(),
    ),
  ]),
  imageCount: sourceRoot.listTextures().length,
}
const original = sourceRoot.listTextures().map((texture) => ({
  name: texture.getName(),
  mime: texture.getMimeType(),
  bytes: texture.getImage()?.byteLength ?? 0,
}))
await source.transform(
  meshopt({
    encoder: MeshoptEncoder,
    level: 'high',
    quantizePosition: 16,
    quantizeNormal: 12,
    quantizeTexcoord: 14,
  }),
  textureCompress({
    encoder: sharp,
    targetFormat: 'webp',
    resize: [2048, 2048],
    quality: 88,
    effort: 5,
  }),
)
const after = await io.writeBinary(source)
const verify = (await io.readBinary(after)).getRoot()
const actual = {
  meshNames: verify.listMeshes().map((mesh) => mesh.getName()),
  nodes: verify
    .listNodes()
    .map((node) => node.getName())
    .sort(),
  skinJoints: [
    ...new Set(
      verify.listSkins().map((skin) =>
        JSON.stringify(
          skin
            .listJoints()
            .map((joint) => joint.getName())
            .sort(),
        ),
      ),
    ),
  ].sort(),
  targets: verify
    .listMeshes()
    .map((mesh) => [
      mesh.getName(),
      ...mesh.listPrimitives().map((primitive) => primitive.listTargets().length),
    ]),
  targetNames: verify.listMeshes().map((mesh) => [
    mesh.getName(),
    ...mesh.listPrimitives().map((primitive) =>
      primitive
        .listTargets()
        .map((target) => target.getName())
        .sort(),
    ),
  ]),
  imageCount: verify.listTextures().length,
}
if (
  JSON.stringify(actual.meshNames) !== JSON.stringify(signatures.meshNames) ||
  JSON.stringify(actual.nodes) !== JSON.stringify(signatures.nodes) ||
  JSON.stringify(actual.skinJoints) !== JSON.stringify(signatures.skinJoints) ||
  JSON.stringify(actual.targets) !== JSON.stringify(signatures.targets) ||
  JSON.stringify(actual.targetNames) !== JSON.stringify(signatures.targetNames) ||
  actual.imageCount !== signatures.imageCount
) {
  throw new Error('Optimized model failed the mesh, skeleton or expression integrity check')
}
const optimized = verify.listTextures().map((texture) => ({
  name: texture.getName(),
  mime: texture.getMimeType(),
  bytes: texture.getImage()?.byteLength ?? 0,
}))
if (optimized.some((texture) => texture.mime !== 'image/webp'))
  throw new Error('One or more textures did not convert to WebP')
const report = {
  source: 'TalkingHead v1.8.2 CC0 MPFB; unmodified upstream source SHA-1 Git blob: ' + sourceHash,
  sourceBytes: before.byteLength,
  optimizedBytes: after.byteLength,
  reductionPercent: Number((100 * (1 - after.byteLength / before.byteLength)).toFixed(1)),
  transforms: [
    'EXT_meshopt_compression high; POSITION 16 bits, NORMAL 12 bits, UV 14 bits',
    'WebP quality 88, effort 5, longest side 2048; alpha retained',
  ],
  integrity: {
    meshCount: actual.meshNames.length,
    nodes: actual.nodes.length,
    skinSignatures: actual.skinJoints.length,
    joints: JSON.parse(actual.skinJoints[0]).length,
    meshesWithTargets: actual.targets.filter((entry) => Math.max(...entry.slice(1)) > 0).length,
    targetNamesChecked: true,
  },
  original,
  optimized,
  caveat:
    'Position and normal/UV attributes are quantized. GPU texture MB is estimated from decoded RGBA pixels with a full mip chain, not queried device allocation.',
}
await writeFile(output, after)
await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 2))
