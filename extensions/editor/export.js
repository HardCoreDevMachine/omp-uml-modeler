export function bindExport({ state, show, background }) {
  const svg = document.querySelector('#diagram');
  document.querySelector('#export').addEventListener('click', async () => {
    if (!state.model) return;
    try {
      const format = document.querySelector('#export-format').value;
      const copy = svg.cloneNode(true);
      const viewBox = svg.viewBox.baseVal;
      const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      copy.setAttribute('width', String(viewBox.width));
      copy.setAttribute('height', String(viewBox.height));
      copy.style.width = `${viewBox.width}px`;
      copy.style.height = `${viewBox.height}px`;
      if (document.documentElement.dataset.theme) copy.dataset.theme = document.documentElement.dataset.theme;
      style.textContent = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules].map(rule => rule.cssText)).join('\n');
      copy.querySelector('defs').prepend(style);
      rect.setAttribute('width', String(viewBox.width));
      rect.setAttribute('height', String(viewBox.height));
      const color = getComputedStyle(document.documentElement).getPropertyValue(background).trim();
      rect.setAttribute('fill', color);
      copy.insertBefore(rect, copy.firstChild);
      const source = new XMLSerializer().serializeToString(copy);
      let blob;
      if (format === 'svg') {
        blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
      } else {
        const image = new Image();
        await new Promise((resolve, reject) => {
          image.onload = resolve;
          image.onerror = () => reject(new Error('Не удалось подготовить изображение.'));
          image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
        });
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Браузер не поддерживает экспорт изображений.');
        canvas.width = viewBox.width;
        canvas.height = viewBox.height;
        context.fillStyle = color;
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0);
        blob = await new Promise(resolve => canvas.toBlob(resolve, format === 'png' ? 'image/png' : 'image/jpeg', 0.92));
        if (!blob) throw new Error('Не удалось создать изображение.');
      }
      const link = document.createElement('a');
      const title = state.model.title.trim().replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-') || 'uml-diagram';
      link.href = URL.createObjectURL(blob);
      link.download = `${title}.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 0);
      show(`${format.toUpperCase()} скачан.`);
    } catch (error) {
      show(error instanceof Error ? error.message : String(error), true);
    }
  });
}
