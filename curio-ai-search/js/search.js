// Puts assets in order for a search, by what they show and by what their own text says.

// Brings those with the same tag or name in the order of their pictures.
const PICTURE = 0.1

/** The ids of the `limit` best among `items` (`id -> { texts }`) for `search`, which the embedder made of the words. The better of an item's picture and its texts decides. */
export function ranked(search, { model, pictures, texts, items, limit }) {
  const { offset, unlike } = model.texts
  const shown = pictures.scores(search.pictures)
  const said = texts.scores(search.texts)
  const found = []
  for (const [id, item] of items) {
    const picture = shown.get(id)?.score
    let best = picture ?? -1
    for (const t of item.texts) best = Math.max(best, (said.get(t)?.score ?? -2) + offset)
    if (best > -1) found.push({ id, score: best + PICTURE * (picture ?? unlike) })
  }
  return found.sort((a, b) => b.score - a.score).slice(0, limit).map((f) => f.id)
}
