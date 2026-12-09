import { Component, ElementRef, HostListener, signal, viewChild, OnInit, computed } from '@angular/core';

type AppStatus = 'idle' | 'ready' | 'counting' | 'complete' | 'finished';
type TemplateId = 'photostrip' | 'friendsmas';

interface TemplateSlot {
  photoIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface TemplateConfig {
  image: string;
  photoCount: number;
  slots: TemplateSlot[];
}

const TEMPLATES: Record<TemplateId, TemplateConfig> = {
  photostrip: {
    image: '/photostriptemplate.png',
    photoCount: 4,
    slots: [
      { photoIndex: 0, x: 48, y: 57, width: 410, height: 300 },
      { photoIndex: 1, x: 48, y: 377, width: 410, height: 300 },
      { photoIndex: 2, x: 48, y: 699, width: 410, height: 300 },
      { photoIndex: 3, x: 48, y: 1020, width: 410, height: 300 },
      { photoIndex: 0, x: 543, y: 57, width: 410, height: 300 },
      { photoIndex: 1, x: 543, y: 377, width: 410, height: 300 },
      { photoIndex: 2, x: 543, y: 699, width: 410, height: 300 },
      { photoIndex: 3, x: 543, y: 1020, width: 410, height: 300 },
    ],
  },
  friendsmas: {
    image: '/Friendsmas.png',
    photoCount: 3,
    slots: [
      { photoIndex: 0, x: 74, y: 42, width: 635, height: 441 },
      { photoIndex: 1, x: 771, y: 42, width: 635, height: 441 },
      { photoIndex: 2, x: 74, y: 517, width: 635, height: 441 },
    ],
  },
};

@Component({
  selector: 'app-root',
  imports: [],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  protected readonly title = signal('photobooth-app');
  protected readonly status = signal<AppStatus>('idle');
  protected readonly selectedTemplate = signal<TemplateId>('friendsmas');
  protected readonly captureCount = computed(() => TEMPLATES[this.selectedTemplate()].photoCount);
  protected readonly countdown = signal<number | null>(null);
  protected readonly photos = signal<string[]>([]);
  protected readonly isCapturing = signal(false);
  protected readonly cameras = signal<{ id: string; label: string }[]>([]);
  protected readonly selectedCameraId = signal<string | null>(null);
  protected readonly templatePreviewUrl = signal<string | null>(null);
  protected readonly volumeValue = signal<number>(0);

  private readonly videoPreview = viewChild.required<ElementRef<HTMLVideoElement>>('videoPreview');
  private stream: MediaStream | null = null;
  private captureIndex = 0;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private readonly countdownAudio = new Audio('/timersound.mp3');
  private readonly captureAudio = new Audio('/startsound.mp3');


  async startCamera(deviceId?: string | null): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.status.set('idle');
      return;
    }

    this.stopCameraStream();

    const video = this.videoPreview().nativeElement;

    try {
      const videoConstraints: any = {
        width: { ideal: 1280 },
        height: { ideal: 720 },
      };

      if (deviceId) {
        videoConstraints.deviceId = { exact: deviceId };
      } else {
        videoConstraints.facingMode = 'user';
      }

      this.stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });

      video.srcObject = this.stream;
      await video.play();
      this.status.set('ready');
    } catch {
      this.status.set('idle');
    }
  }

  async startCameraAndBegin(): Promise<void> {
    await this.startCamera(this.selectedCameraId());
    if (this.status() === 'ready') {
      await this.beginCaptureSequence();
    }
  }

  onContinue(): void {
    if (this.templatePreviewUrl()) {
      void this.downloadTemplate();
    } else {
      void this.showTemplatePreview();
    }
  }

  selectTemplate(template: TemplateId): void {
    if (this.status() !== 'idle' && this.status() !== 'ready') {
      return;
    }

    this.selectedTemplate.set(template);
  }

  async updateCameraList(): Promise<void> {
    if (!navigator.mediaDevices?.enumerateDevices) {
      this.cameras.set([]);
      this.selectedCameraId.set(null);
      return;
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = devices.filter((d) => d.kind === 'videoinput');

      const mapped = videoDevices.map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }));
      this.cameras.set(mapped);

      // Preserve current selection if still available, otherwise pick first
      const current = this.selectedCameraId();
      const found = mapped.find((m) => m.id === current);
      if (found) {
        this.selectedCameraId.set(found.id);
      } else if (mapped.length > 0) {
        this.selectedCameraId.set(mapped[0].id);
      } else {
        this.selectedCameraId.set(null);
      }
    } catch {
      this.cameras.set([]);
      this.selectedCameraId.set(null);
    }
  }

  ngOnInit(): void {
    void this.updateCameraList();
  }

  getSelectedCameraLabel(): string | null {
    const id = this.selectedCameraId();
    if (!id) return null;
    const cam = this.cameras().find((c) => c.id === id);
    return cam?.label ?? null;
  }

  onCameraChange(event: Event): void {
    const target = event.target as HTMLSelectElement | null;
    const value = target?.value ?? null;
    if (value) {
      this.selectedCameraId.set(value);
      void this.startCamera(value);
    } else {
      this.selectedCameraId.set(null);
    }
  }

  onVolumeInput(event: Event): void {
    const target = event.target as HTMLInputElement | null;
    const value = Number(target?.value ?? 0);
    this.volumeValue.set(value);
  }

  decreaseVolume(): void {
    this.volumeValue.update((current) => Math.max(0, current - 2));
  }

  increaseVolume(): void {
    this.volumeValue.update((current) => Math.min(6, current + 2));
  }

  async beginCaptureSequence(): Promise<void> {
    if (this.status() === 'counting' || this.status() === 'complete') {
      return;
    }

    this.photos.set([]);
    this.templatePreviewUrl.set(null);
    this.volumeValue.set(0);
    this.captureIndex = 0;
    this.status.set('counting');
    this.runNextShot();
  }

  @HostListener('document:keydown.enter', ['$event'])
  onEnterPress(event: Event): void {
    const keyboardEvent = event as KeyboardEvent;
    if (this.status() === 'ready') {
      keyboardEvent.preventDefault();
      void this.beginCaptureSequence();
    } else if (this.status() === 'complete') {
      keyboardEvent.preventDefault();
      if (this.templatePreviewUrl()) {
        void this.downloadTemplate();
      } else {
        void this.showTemplatePreview();
      }
    } else if (this.status() === 'finished') {
      keyboardEvent.preventDefault();
      void this.startOver();
    }
  }

  @HostListener('document:keydown', ['$event'])
  onDocumentKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft') {
      this.decreaseVolume();
      event.preventDefault();
    } else if (event.key === 'ArrowRight') {
      this.increaseVolume();
      event.preventDefault();
    }
  }

  private runNextShot(): void {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
    }

    if (this.captureIndex >= this.captureCount()) {
      this.status.set('complete');
      this.isCapturing.set(false);
      return;
    }

    this.countdown.set(5);
    this.isCapturing.set(true);
    void this.playCountdownSound();

    this.countdownTimer = setInterval(() => {
      const current = this.countdown() ?? 0;

      if (current <= 1) {
        if (this.countdownTimer) {
          clearInterval(this.countdownTimer);
          this.countdownTimer = null;
        }
        void this.takePhoto().then(() => {
          this.captureIndex += 1;
          this.countdown.set(null);
          this.isCapturing.set(false);

          if (this.captureIndex < this.captureCount()) {
            window.setTimeout(() => this.runNextShot(), 400);
          } else {
            this.status.set('complete');
          }
        });

        return;
      }

      this.countdown.set(current - 1);
      void this.playCountdownSound();
    }, 1000);
  }

  private async takePhoto(): Promise<void> {
    void this.playCaptureSound();

    const video = this.videoPreview().nativeElement;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;

    const context = canvas.getContext('2d');
    if (!context) {
      return;
    }

    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');

    this.photos.update((current) => [...current, dataUrl]);
  }

  private async playCountdownSound(): Promise<void> {
    this.countdownAudio.currentTime = 0;
    try {
      await this.countdownAudio.play();
    } catch {
      // ignore autoplay restrictions
    }
  }

  private async playCaptureSound(): Promise<void> {
    this.captureAudio.currentTime = 0;
    try {
      await this.captureAudio.play();
    } catch {
      // ignore autoplay restrictions
    }
  }

  resetSession(): void {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    this.captureIndex = 0;
    this.countdown.set(null);
    this.photos.set([]);
    this.isCapturing.set(false);
    this.templatePreviewUrl.set(null);
    this.volumeValue.set(0);
    const cameraIsActive = this.stream?.getVideoTracks().some((track) => track.readyState === 'live') ?? false;
    if (cameraIsActive) {
      this.status.set('ready');
    } else {
      this.stopCameraStream();
      this.status.set('idle');
    }
  }

  async startOver(): Promise<void> {
    this.resetSession();
  }

  downloadPhoto(index: number): void {
    const photo = this.photos()[index];
    if (!photo) {
      return;
    }

    const link = document.createElement('a');
    link.href = photo;
    link.download = `photobooth-shot-${index + 1}.png`;
    link.click();
  }

  async downloadTemplate(): Promise<void> {
    const photos = this.photos();
    if (photos.length < this.captureCount()) {
      return;
    }

    const dataUrl = this.templatePreviewUrl() ?? await this.renderTemplate(photos);
    if (!dataUrl) {
      return;
    }

    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = this.volumeValue() + '_' + new Date().toISOString().slice(0, 19).replace(/:/g, '-') + '.png';
    link.click();
    this.status.set('finished');
  }

  async showTemplatePreview(): Promise<void> {
    const photos = this.photos();
    if (photos.length < this.captureCount()) {
      return;
    }

    const dataUrl = await this.renderTemplate(photos);
    if (dataUrl) {
      this.templatePreviewUrl.set(dataUrl);
    }
  }

  private async renderTemplate(photos: string[]): Promise<string | null> {
    const config = TEMPLATES[this.selectedTemplate()];
    const template = await this.loadImage(config.image);
    const images = await Promise.all(
      photos.slice(0, config.photoCount).map((photo) => this.loadImage(photo))
    );

    const canvas = document.createElement('canvas');
    canvas.width = template.width;
    canvas.height = template.height;

    const context = canvas.getContext('2d');
    if (!context) {
      return null;
    }

    config.slots.forEach((slot) => {
      const image = images[slot.photoIndex];
      const { x, y, width, height } = slot;
      const scale = Math.max(width / image.width, height / image.height);
      const sourceWidth = width / scale;
      const sourceHeight = height / scale;
      const sourceX = (image.width - sourceWidth) / 2;
      const sourceY = (image.height - sourceHeight) / 2;

      context.save();
      context.beginPath();
      context.rect(x, y, width, height);
      context.clip();
      context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, x, y, width, height);
      context.restore();
    });

    context.drawImage(template, 0, 0, canvas.width, canvas.height);

    return canvas.toDataURL('image/png');
  }

  private loadImage(source: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Unable to load image'));
      image.src = source;
    });
  }

  private stopCameraStream(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }

  ngOnDestroy(): void {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
    }

    this.stopCameraStream();
  }
}
