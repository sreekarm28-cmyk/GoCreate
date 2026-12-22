function setupImageMarkup() {
  const dialog = document.getElementById('image-markup');
  const canvas = document.getElementById('markup-canvas');
  const context = canvas.getContext('2d');
  const status = document.getElementById('markup-status');
  const brush = document.getElementById('markup-brush');
  const undo = document.getElementById('markup-undo');
  const clear = document.getElementById('markup-clear');
  const use = document.getElementById('markup-use');
  let image;
  let strokes = [];
  let activeStroke;
  let pointerId;
  let apply;
  let session = 0;
  let exporting = false;

  function updateControls() {
    undo.disabled = clear.disabled = use.disabled = exporting || strokes.length === 0;
  }

  function redraw() {
    if (!image || canvas.hidden) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    context.strokeStyle = context.fillStyle = 'rgba(245, 26, 57, .6)';
    context.lineCap = context.lineJoin = 'round';
    for (const stroke of strokes) {
      const [first, ...rest] = stroke.points;
      context.lineWidth = stroke.width;
      context.beginPath();
      if (!rest.length) {
        context.arc(first.x, first.y, stroke.width / 2, 0, Math.PI * 2);
        context.fill();
      } else {
        context.moveTo(first.x, first.y);
        for (const point of rest) context.lineTo(point.x, point.y);
        context.stroke();
      }
    }
    updateControls();
  }

  function pointAt(event) {
    const bounds = canvas.getBoundingClientRect();
    const x = (event.clientX - bounds.left) * canvas.width / bounds.width;
    const y = (event.clientY - bounds.top) * canvas.height / bounds.height;
    return { x: Math.max(0, Math.min(canvas.width, x)), y: Math.max(0, Math.min(canvas.height, y)) };
  }

  canvas.onpointerdown = event => {
    if (!image || exporting || activeStroke || event.button !== 0 || canvas.hidden) return;
    pointerId = event.pointerId;
    canvas.setPointerCapture(pointerId);
    activeStroke = { width: Number(brush.value) * Math.max(canvas.width, canvas.height) / 1000, points: [pointAt(event)] };
    strokes.push(activeStroke);
    redraw();
  };
  canvas.onpointermove = event => {
    if (!activeStroke || event.pointerId !== pointerId) return;
    activeStroke.points.push(pointAt(event));
    redraw();
  };
  function endStroke(event) {
    if (event.pointerId !== pointerId) return;
    activeStroke = null;
    pointerId = null;
  }
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = endStroke;
  undo.onclick = () => { strokes.pop(); redraw(); };
  clear.onclick = () => { strokes = []; redraw(); };
  use.onclick = () => {
    if (exporting || !strokes.length) return;
    const currentSession = session;
    exporting = true;
    activeStroke = null;
    updateControls();
    canvas.toBlob(blob => {
      if (currentSession !== session || !dialog.open) return;
      exporting = false;
      if (!blob || blob.size > 8 * 1024 * 1024) {
        status.textContent = 'Could not prepare the marked image. Try again.';
        updateControls();
        return;
      }
      const file = new File([blob], 'marked-area.jpg', { type: 'image/jpeg' });
      dialog.close();
      apply(file);
    }, 'image/jpeg', .94);
  };

  return function openMarkup(url, label, onUse) {
    const currentSession = ++session;
    strokes = [];
    exporting = false;
    activeStroke = null;
    pointerId = null;
    apply = onUse;
    canvas.hidden = true;
    status.textContent = 'Loading image…';
    document.getElementById('markup-title').textContent = `Mark area on ${label}`;
    updateControls();
    dialog.showModal();
    const loading = new Image();
    loading.onload = () => {
      if (session !== currentSession || !dialog.open) return;
      image = loading;
      const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.hidden = false;
      status.textContent = 'Paint over the part you want to edit.';
      redraw();
    };
    loading.onerror = () => {
      if (session === currentSession && dialog.open) status.textContent = 'Could not open this image.';
    };
    loading.src = url;
  };
}
