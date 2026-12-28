import createJpegliModule from "./jpegli.js";
const SAMPLING_VALUES = {
    "444": 0,
    "422": 1,
    "420": 2,
    "440": 3,
};
let modulePromise;
function getModule() {
    modulePromise ??= createJpegliModule().catch((error) => {
        modulePromise = undefined;
        throw error;
    });
    return modulePromise;
}
function readCString(heap, pointer) {
    let end = pointer;
    while (end < heap.length && heap[end] !== 0)
        end += 1;
    return new TextDecoder().decode(heap.subarray(pointer, end));
}
function validateImageData(imageData) {
    if (imageData == null || typeof imageData !== "object") {
        throw new TypeError("imageData must be an ImageData-compatible object");
    }
    const { width, height, data } = imageData;
    if (!Number.isSafeInteger(width) || width <= 0) {
        throw new RangeError("imageData.width must be a positive integer");
    }
    if (!Number.isSafeInteger(height) || height <= 0) {
        throw new RangeError("imageData.height must be a positive integer");
    }
    if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray)) {
        throw new TypeError("imageData.data must be a Uint8Array or Uint8ClampedArray");
    }
    const expectedLength = width * height * 4;
    if (width > 65500 || height > 65500) {
        throw new RangeError("JPEG dimensions must not exceed 65500 pixels per side");
    }
    if (!Number.isSafeInteger(expectedLength) || expectedLength > 0x7fffffff || data.byteLength !== expectedLength) {
        throw new RangeError("imageData.data must contain exactly width * height * 4 RGBA bytes");
    }
    if (imageData.colorSpace !== undefined && imageData.colorSpace !== "srgb") {
        throw new RangeError("Only sRGB ImageData is supported");
    }
    return expectedLength;
}
/** Encode sRGB RGBA pixels as a JPEG using JPEGli. */
export async function encode(imageData, options = {}) {
    const inputLength = validateImageData(imageData);
    const { width, height, data } = imageData;
    if (options === null || typeof options !== "object") {
        throw new TypeError("options must be an object");
    }
    for (const name of ["progressive", "adaptiveQuantization", "optimizeCoding"]) {
        if (options[name] !== undefined && typeof options[name] !== "boolean") {
            throw new TypeError(`options.${name} must be a boolean`);
        }
    }
    const distance = options.distance ?? 1;
    if (!Number.isFinite(distance) || distance < 0 || distance > 25) {
        throw new RangeError("options.distance must be a finite number between 0 and 25");
    }
    const chromaSubsampling = options.chromaSubsampling ?? "444";
    if (!Object.hasOwn(SAMPLING_VALUES, chromaSubsampling)) {
        throw new RangeError('options.chromaSubsampling must be "444", "422", "420", or "440"');
    }
    const module = await getModule();
    if (data.byteLength !== inputLength) {
        throw new RangeError("Input buffer was detached or resized during initialization");
    }
    const inputPointer = module._malloc(inputLength);
    if (inputPointer === 0)
        throw new Error("Unable to allocate WASM input memory");
    try {
        module.HEAPU8.set(data, inputPointer);
        const status = module._jpegli_wasm_encode(inputPointer, width, height, distance, SAMPLING_VALUES[chromaSubsampling], (options.progressive ?? true) ? 1 : 0, (options.adaptiveQuantization ?? true) ? 1 : 0, (options.optimizeCoding ?? true) ? 1 : 0);
        if (status !== 0) {
            const errorPointer = module._jpegli_wasm_error();
            const message = errorPointer === 0
                ? "JPEGli encoding failed"
                : readCString(module.HEAPU8, errorPointer);
            throw new Error(message);
        }
        const outputPointer = module._jpegli_wasm_output_data();
        const outputLength = module._jpegli_wasm_output_size();
        if (outputPointer === 0 || outputLength === 0) {
            throw new Error("JPEGli returned an empty output");
        }
        return module.HEAPU8.slice(outputPointer, outputPointer + outputLength);
    }
    finally {
        module._jpegli_wasm_release_output();
        module._free(inputPointer);
    }
}
//# sourceMappingURL=index.js.map