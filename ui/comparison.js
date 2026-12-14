const comparisonDialog = document.getElementById('image-comparison');
const comparisonChoices = document.getElementById('comparison-choices');
const comparisonResults = document.getElementById('comparison-results');
const comparisonHelp = document.getElementById('comparison-help');
const comparisonCount = document.getElementById('comparison-count');
const comparisonShow = document.getElementById('comparison-show');
const comparisonBack = document.getElementById('comparison-back');
const maxComparisonImages = 4;

function comparisonImage(item, decorative = false) {
  const image = document.createElement('img');
  image.src = item.url;
  image.alt = decorative ? '' : `Image ${item.number}`;
  image.loading = 'lazy';
  return image;
}

function showComparisonResults(show) {
  comparisonChoices.hidden = comparisonHelp.hidden = comparisonCount.hidden = comparisonShow.hidden = show;
  comparisonResults.hidden = comparisonBack.hidden = !show;
}

function openImageComparison(images) {
  if (images.length < 2) return;

  const choices = images.map(item => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    const caption = document.createElement('span');
    caption.textContent = `Image ${item.number}`;
    label.append(comparisonImage(item, true), input, caption);
    return { item, input, label };
  });
  const selected = () => choices.filter(({ input }) => input.checked);
  comparisonChoices.onchange = () => {
    const count = selected().length;
    comparisonCount.textContent = `${count} of ${maxComparisonImages} selected`;
    comparisonShow.disabled = count < 2;
    for (const { input } of choices) {
      input.disabled = count >= maxComparisonImages && !input.checked;
    }
  };
  comparisonShow.onclick = () => {
    if (comparisonShow.disabled) return;
    const imagesToShow = selected();
    comparisonResults.style.setProperty('--image-count', imagesToShow.length);
    comparisonResults.replaceChildren(...imagesToShow.map(({ item }) => {
      const figure = document.createElement('figure');
      const caption = document.createElement('figcaption');
      caption.textContent = `Image ${item.number}`;
      figure.append(comparisonImage(item), caption);
      return figure;
    }));
    showComparisonResults(true);
    document.getElementById('comparison-title').focus();
  };
  comparisonBack.onclick = () => {
    showComparisonResults(false);
    choices.find(({ input }) => input.checked)?.input.focus();
  };
  comparisonChoices.replaceChildren(...choices.map(({ label }) => label));
  comparisonResults.replaceChildren();
  showComparisonResults(false);
  comparisonChoices.onchange();
  comparisonDialog.showModal();
}
