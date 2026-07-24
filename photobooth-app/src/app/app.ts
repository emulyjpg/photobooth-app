import { Component, ElementRef, signal, viewChild } from '@angular/core';

type AppStatus = 'idle' | 'ready' | 'counting' | 'complete';

@Component({
  selector: 'app-root',
  imports: [],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected readonly title = signal('photobooth-app');
  protected readonly status = signal<AppStatus>('idle');
  protected readonly countdown = signal<number | null>(null);
  protected readonly photos = signal<string[]>([]);
  protected readonly isCapturing = signal(false);

  private readonly videoPreview = viewChild.required<ElementRef<HTMLVideoElement>>('videoPreview');
  private stream: MediaStream | null = null;
  private captureIndex = 0;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;

  async startCamera(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.status.set('idle');
      return;
    }

    this.stopCameraStream();

    const video = this.videoPreview().nativeElement;

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      video.srcObject = this.stream;
      await video.play();
      this.status.set('ready');
    } catch {
      this.status.set('idle');
    }
  }

  async beginCaptureSequence(): Promise<void> {
    if (this.status() === 'counting' || this.status() === 'complete') {
      return;
    }

    this.photos.set([]);
    this.captureIndex = 0;
    this.status.set('counting');
    this.runNextShot();
  }

  private runNextShot(): void {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
    }

    if (this.captureIndex >= 4) {
      this.status.set('complete');
      this.isCapturing.set(false);
      return;
    }

    this.countdown.set(3);
    this.isCapturing.set(true);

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

          if (this.captureIndex < 4) {
            window.setTimeout(() => this.runNextShot(), 400);
          } else {
            this.status.set('complete');
          }
        });

        return;
      }

      this.countdown.set(current - 1);
    }, 1000);
  }

  private async takePhoto(): Promise<void> {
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

  resetSession(): void {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }

    this.captureIndex = 0;
    this.countdown.set(null);
    this.photos.set([]);
    this.isCapturing.set(false);
    this.status.set('ready');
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

  downloadStrip(): void {
    const photos = this.photos();
    if (photos.length < 4) {
      return;
    }

    void this.renderStrip(photos);
  }

  private async renderStrip(photos: string[]): Promise<void> {
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 1200;

    const context = canvas.getContext('2d');
    if (!context) {
      return;
    }

    context.fillStyle = '#fdf7ef';
    context.fillRect(0, 0, canvas.width, canvas.height);

    context.strokeStyle = '#d4c4ae';
    context.lineWidth = 12;
    context.strokeRect(22, 22, canvas.width - 44, canvas.height - 44);

    const slots = [
      [40, 40, 720, 500],
      [800, 40, 720, 500],
      [40, 580, 720, 500],
      [800, 580, 720, 500],
    ];

    const images = await Promise.all(
      photos.map((photo) => this.loadImage(photo))
    );

    slots.forEach((slot, index) => {
      const [x, y, width, height] = slot;
      const image = images[index];
      context.drawImage(image, 0, 0, image.width, image.height, x, y, width, height);
      context.fillStyle = '#2f2a2a';
      context.font = '600 28px Arial';
      context.fillText(`Frame ${index + 1}`, x + 18, y + 26);
    });

    const link = document.createElement('a');
    link.href = canvas.toDataURL('image/png');
    link.download = 'photobooth-strip-underlay.png';
    link.click();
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
