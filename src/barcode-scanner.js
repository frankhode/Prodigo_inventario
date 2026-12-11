// Solo se aceptan identificadores completos: nunca convertir una lectura parcial
// ni otro código comercial en un número de inventario.
export function inventoryBarcode(value) {
  const code = String(value ?? '').trim().toUpperCase();
  if (!/^P\d{6}$/.test(code) || code === 'P000000')
    throw Error('El código no es una etiqueta de Pródigo. Debe tener P y seis números, por ejemplo P001294.');
  return code;
}

export function barcodeCameraError(error) {
  if (['NotAllowedError','SecurityError'].includes(error.name))
    return 'Permití el uso de la cámara en el navegador o ingresá el código abajo.';
  if (error.name === 'NotFoundError') return 'No se encontró una cámara. Podés ingresar el código abajo.';
  return 'No se pudo abrir el escáner. Cerrá otras apps que usen la cámara y reintentá, o ingresá el código abajo.';
}

export class BarcodeScanner {
  constructor(video, {
    mediaDevices = globalThis.navigator?.mediaDevices,
    Detector = globalThis.BarcodeDetector,
    loadReader = () => import('@zxing/browser'),
    createCanvas = () => document.createElement('canvas')
  } = {}) {
    Object.assign(this,{video,mediaDevices,Detector,loadReader,createCanvas});
    this.generation = 0;
  }
  stop() {
    this.generation++;
    clearTimeout(this.timer);
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.video.pause();
    this.video.srcObject = null;
  }
  async start(onResult, onError) {
    this.stop();
    const generation = this.generation;
    const active = () => generation === this.generation;
    const found = value => {
      if (!active()) return;
      this.stop();
      onResult(value);
    };
    try {
      if (!this.mediaDevices?.getUserMedia) throw Error('Camera unavailable');
      const stream = await this.mediaDevices.getUserMedia({audio:false,video:{
        facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720},frameRate:{ideal:15,max:20}
      }});
      if (!active()) { stream.getTracks().forEach(track => track.stop()); return false; }
      this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play();
      if (!active()) return false;
      const fallback = async () => {
        const {BrowserMultiFormatReader} = await this.loadReader();
        if (!active()) return;
        const reader = new BrowserMultiFormatReader();
        const canvas = this.createCanvas();
        const context = canvas.getContext('2d',{willReadFrequently:true});
        if (!context) throw Error('Canvas unavailable');
        const scan = () => {
          if (!active()) return;
          let value;
          if (this.video.videoWidth && this.video.videoHeight) {
            if (canvas.width !== this.video.videoWidth) canvas.width = this.video.videoWidth;
            if (canvas.height !== this.video.videoHeight) canvas.height = this.video.videoHeight;
            context.drawImage(this.video,0,0,canvas.width,canvas.height);
            try { value = reader.decodeFromCanvas(canvas).getText(); }
            catch { /* Es normal no encontrar un código en todos los cuadros. */ }
          }
          if (value) { found(value); return; }
          this.timer = setTimeout(scan,180);
        };
        scan();
      };
      let detector;
      try {
        const supported = await this.Detector?.getSupportedFormats();
        if (!active()) return false;
        // Code 128 y Code 39 admiten la P de nuestros identificadores.
        const formats = ['code_128','code_39','code_93','qr_code'].filter(f => supported?.includes(f));
        if (formats.includes('code_128') && formats.includes('code_39'))
          detector = new this.Detector({formats});
      } catch { /* Usar el lector incluido si el navegador no ofrece uno nativo. */ }
      if (!active()) return false;
      if (!detector) await fallback();
      else {
        const scan = async () => {
          if (!active()) return;
          try {
            const results = await detector.detect(this.video);
            if (!active()) return;
            if (results.length) { found(results[0].rawValue); return; }
            this.timer = setTimeout(scan,150);
          } catch (error) {
            if (!active()) return;
            try { await fallback(); }
            catch (fallbackError) { if (active()) { this.stop(); onError(fallbackError); } }
          }
        };
        void scan();
      }
      return active();
    } catch (error) {
      if (!active()) return false;
      this.stop();
      throw error;
    }
  }
}
