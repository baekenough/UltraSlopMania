export async function buildDeckHtml(deck) {
  return '<!doctype html><html>' + deck.scenes.map(s => s.title).join(' ') + '</html>';
}
