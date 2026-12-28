// The names and taglines the game itself uses.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../../prototypes/galactic-reach/app.js'), 'utf8');
const MARKET_LABELS = vm.runInNewContext(`${app};createGalacticReach({catalog:true})`, {}).MARKET_TIERS.map(tier => [tier.id, tier.name, tier.tagline]);

// Run through the same browser session as the market control checks.
function measureMarketTierLabels(selector, expected) {
  const market = document.querySelector('#market-panel');
  const labels = [...market.querySelectorAll(selector)].filter(label => label.checkVisibility());
  if (labels.length !== expected.length) return [`expected ${expected.length} visible market labels, found ${labels.length}`];

  const problems = [];
  for (const [index, [tier, name, tagline]] of expected.entries()) {
    const label = labels[index];
    const title = label.querySelector('.market-tier-title');
    const subtitle = label.querySelector('.market-tier-tagline');
    if (label.dataset.tier !== tier || title?.textContent.trim() !== name || subtitle?.textContent.trim() !== tagline) {
      problems.push(`${name} label is missing its title or tagline`);
      continue;
    }
    const titleBox = title.getBoundingClientRect();
    const subtitleBox = subtitle.getBoundingClientRect();
    if (getComputedStyle(label).writingMode !== 'horizontal-tb' ||
        parseFloat(getComputedStyle(title).fontSize) <= parseFloat(getComputedStyle(subtitle).fontSize) ||
        titleBox.height <= 0 || subtitleBox.height <= 0 || titleBox.bottom > subtitleBox.top + 1) {
      problems.push(`${name} must have a larger title above its tagline`);
    }

    const cards = [...market.querySelectorAll(`#market-row > [data-market-tier="${tier}"]`)]
      .map(card => card.getBoundingClientRect());
    const left = Math.min(...cards.map(card => card.left));
    const top = Math.min(...cards.map(card => card.top));
    const bottom = Math.max(...cards.map(card => card.bottom));
    const box = label.getBoundingClientRect();
    const textLeft = Math.min(titleBox.left, subtitleBox.left);
    const textRight = Math.max(titleBox.right, subtitleBox.right);
    if (cards.length !== 3 || textLeft < -1 || textRight > left + 1 ||
        titleBox.top < top - 1 || subtitleBox.bottom > bottom + 1) {
      problems.push(`${name} label must be to the left of its cards`);
    }

    for (const line of [title, subtitle]) {
      const text = document.createRange();
      text.selectNodeContents(line);
      if ([...text.getClientRects()].some(rect => rect.left < box.left - 1 || rect.right > box.right + 1)) {
        problems.push(`${name} label text does not fit its column`);
      }
    }
  }
  return problems;
}

function marketTierLabelCheck(selector) {
  return `(${measureMarketTierLabels})(${JSON.stringify(selector)}, ${JSON.stringify(MARKET_LABELS)})`;
}

module.exports = { marketTierLabelCheck };
