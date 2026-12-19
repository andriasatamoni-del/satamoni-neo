function playTones(frequencies: number[], gap: number, length: number) {
  try {
    const audio = new AudioContext();
    frequencies.forEach((frequency, i) => {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      const start = audio.currentTime + i * gap;
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0.25, start);
      volume.gain.exponentialRampToValueAtTime(0.001, start + length);
      tone.connect(volume).connect(audio.destination);
      tone.start(start);
      tone.stop(start + length);
    });
    setTimeout(() => audio.close(), (frequencies.length * gap + length) * 1000 + 300);
  } catch {
    return;
  }
}

export function playNewOrderChime() {
  playTones([880, 1320], 0.25, 0.2);
}

// تنبيه مختلف وأطول للأوردر المعدّل علشان المطبخ والكاشير ياخدوا بالهم إن القديم اتلغى
export function playEditedOrderAlert() {
  playTones([660, 440, 660, 440, 660], 0.22, 0.18);
}
