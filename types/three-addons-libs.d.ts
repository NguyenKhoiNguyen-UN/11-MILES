declare module 'three/addons/libs/ktx-parse.module.js' {
  export interface KTX2Level {
    levelData: Uint8Array;
    uncompressedByteLength: number;
  }

  export interface KTX2DataFormatDescriptorSample {
    bitOffset: number;
    bitLength: number;
    channelType: number;
    samplePosition: [number, number, number, number];
    sampleLower: number;
    sampleUpper: number;
  }

  export interface KTX2DataFormatDescriptorBasicFormat {
    vendorId: number;
    descriptorType: number;
    versionNumber: number;
    descriptorBlockSize?: number;
    colorModel: number;
    colorPrimaries: number;
    transferFunction: number;
    flags: number;
    texelBlockDimension: [number, number, number, number];
    bytesPlane: [number, number, number, number, number, number, number, number];
    samples: KTX2DataFormatDescriptorSample[];
  }

  export class KTX2Container {
    vkFormat: number;
    typeSize: number;
    pixelWidth: number;
    pixelHeight: number;
    pixelDepth: number;
    layerCount: number;
    faceCount: number;
    levelCount?: number;
    supercompressionScheme: number;
    levels: KTX2Level[];
    dataFormatDescriptor: KTX2DataFormatDescriptorBasicFormat[];
    keyValue: Record<string, string | Uint8Array>;
    globalData: unknown;
  }

  export const VK_FORMAT_UNDEFINED: number;
  export const VK_FORMAT_R8G8B8A8_UNORM: number;
  export const VK_FORMAT_R8G8B8A8_SRGB: number;
  export const KHR_DF_MODEL_RGBSDA: number;
  export const KHR_DF_PRIMARIES_BT709: number;
  export const KHR_DF_TRANSFER_LINEAR: number;
  export const KHR_DF_TRANSFER_SRGB: number;
  export const KHR_DF_FLAG_ALPHA_STRAIGHT: number;
  export const KHR_DF_CHANNEL_RGBSDA_RED: number;
  export const KHR_DF_CHANNEL_RGBSDA_GREEN: number;
  export const KHR_DF_CHANNEL_RGBSDA_BLUE: number;
  export const KHR_DF_CHANNEL_RGBSDA_ALPHA: number;
  export const KHR_DF_KHR_DESCRIPTORTYPE_BASICFORMAT: number;
  export const KHR_DF_VENDORID_KHRONOS: number;
  export const KHR_DF_VERSION: number;
  export const KHR_SUPERCOMPRESSION_NONE: number;

  export function createDefaultContainer(): KTX2Container;
  export function read(data: Uint8Array): KTX2Container;
  export function write(container: KTX2Container, options?: { keepWriter?: boolean }): Uint8Array;
}
