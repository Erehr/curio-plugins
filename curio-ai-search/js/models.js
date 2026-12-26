// The models to choose from. A new one of a known kind is one entry here; a new kind needs an adapter in embedder.js.
// `revision` pins the exact files, as vectors of different files can't be compared.

const SHARED = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'preprocessor_config.json', 'processor_config.json']
const weights = (dtype) => ['model', 'vision_encoder'].flatMap((n) => [`onnx/${n}_${dtype}.onnx`, `onnx/${n}_${dtype}.onnx_data`])

export const MODELS = [
  {
    id: 'embeddinggemma-2',
    name: 'EmbeddingGemma 2',
    kind: 'embeddinggemma',
    repo: 'onnx-community/embeddinggemma-2-ONNX',
    revision: 'daa72c51243991dfcaf9f9137d2c573d8f7790c0',
    // the first that this computer can run; their vectors are alike to 0.9999, so they share an index
    builds: [
      { dtype: 'q4f16', needs: 'shader-f16', megabytes: 287, files: [...SHARED, ...weights('q4f16')] },
      { dtype: 'q4', megabytes: 316, files: [...SHARED, ...weights('q4')] },
    ],
    vectors: 'q4',
    dim: 256,
    // image tokens, 70 being about what a 512 px thumbnail holds, and how many pictures at once are fastest on a graphics card
    details: [{ id: 'fast', tokens: 35, atOnce: 8 }, { id: 'standard', tokens: 70, atOnce: 4 }, { id: 'precise', tokens: 280, atOnce: 1 }],
    // Scores of texts are far higher than those of pictures, and long or general texts are close to every search.
    // A text loses `bias` times its score for the average of the `plain` searches, and `offset` brings the rest to the scale of pictures, where `unlike` is a picture that has nothing to do with the search.
    texts: {
      atOnce: 32,
      bias: 0.5,
      offset: 0.268,
      unlike: 0.61,
      plain: ['sky', 'a person', 'red', 'old building', 'text', 'music', 'food on a table', 'nature', 'work documents', 'night', 'portrait', 'abstract pattern', 'vehicle', 'family', 'holiday', 'dinosaur', 'blue car', 'city street', 'water', 'happy moment'],
    },
  },
]

/** The model with the files for this computer; `card` says whether a graphics card runs it. */
export async function fitted(model) {
  const card = await navigator.gpu?.requestAdapter().catch(() => null)
  return { ...model, ...model.builds.find((b) => !b.needs || card?.features.has(b.needs)), card: !!card }
}

export const detailOf = (model, id) => model.details.find((d) => d.id === id) || model.details.find((d) => d.id === 'standard')

/** Names everything a picture's vector depends on: only vectors with the same key are compared. */
export const keyOf = (model, detail) => `${model.id}-${model.revision.slice(0, 7)}-${model.vectors}-${detail.tokens}-${model.dim}`

/** The same for texts, which every detail shares. */
export const textKeyOf = (model) => `${model.id}-${model.revision.slice(0, 7)}-${model.vectors}-text-${model.dim}`
