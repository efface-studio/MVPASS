// Frame numbers match the tablet, QR and reception cuts in ops/product-film/hardware.
const chapters = [
  { id: "tablet", start: 0, preview: 0, wide: "hardware", square: "hardware-open" },
  { id: "phone", start: 150, preview: 221, wide: "hardware-phone", square: "hardware-phone-small" },
  { id: "kiosk", start: 300, preview: 340, wide: "hardware-kiosk", square: "hardware-kiosk-small" },
] as const;
export type Device = (typeof chapters)[number]["id"];

const lastFrame = 450;
export const filmTravel = 0.96;
export function hardwareCover(portrait: boolean, chapter: (typeof chapters)[number] = chapters[0]) {
  return "/product/" + (portrait ? chapter.square : chapter.wide) + ".webp?v=321.2";
}

export function connectDeviceChapters(
  track: HTMLElement,
  stage: HTMLElement,
  movie: HTMLVideoElement,
  portrait: MediaQueryList,
) {
  const buttons = Array.from(stage.querySelectorAll<HTMLButtonElement>("[data-jump]"));
  let current = chapters.find((chapter) => chapter.id === stage.dataset.device) ?? chapters[0];

  const chapterAt = (frame: number) => chapters.findLast((chapter) => chapter.start <= frame) ?? chapters[0];
  // Sample the outgoing film once per scene change. Both images share the
  // same crop and mask. Finish the dissolve even if scrolling stops on a cut.
  const layer = stage.querySelector("canvas");
  let fading: Animation | undefined;
  let focus: Animation | undefined;
  function clear() {
    fading?.cancel();
    focus?.cancel();
    fading = focus = undefined;
    if (layer && !layer.hidden) {
      layer.hidden = true;
      layer.width = layer.height = 0;
    }
  }
  function beforeSeek(frame: number) {
    if (
      !layer ||
      chapterAt(frame) === current ||
      movie.readyState < 2 ||
      !stage.hasAttribute("data-loaded") ||
      stage.hasAttribute("data-still")
    )
      return;
    const previous = layer.getContext("2d", { alpha: false });
    if (!previous) return;
    if (layer.hidden) {
      layer.width = movie.videoWidth;
      layer.height = movie.videoHeight;
    }
    // Reversing during a transition starts from the current mix.
    previous.globalAlpha = fading ? 1 - (fading.effect?.getComputedTiming().progress ?? 0) : 1;
    previous.drawImage(movie, 0, 0, layer.width, layer.height);
    fading?.cancel();
    focus?.cancel();
    fading = focus = undefined;
    layer.hidden = false;
  }
  function dissolve() {
    if (!layer || layer.hidden || fading) return;
    const duration = 640;
    fading = layer.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration,
      easing: "cubic-bezier(.66,0,.28,1)",
      fill: "forwards",
    });
    focus = movie.parentElement?.animate(
      [
        { filter: "blur(0)" },
        { filter: "blur(clamp(3px, .64vw, 10px))", offset: 0.45 },
        { filter: "blur(0)" },
      ],
      { duration, easing: "ease-in-out" },
    );
    fading.onfinish = (event) => {
      if (event.target === fading) clear();
    };
  }

  // Update on a cut, never on every scroll event. Native buttons keep focus
  // when the current screen changes during forward or backward scrubbing.
  const show = (next: (typeof chapters)[number]) => {
    if (stage.dataset.device === next.id) return;
    current = next;
    stage.dataset.device = next.id;
    for (const button of buttons) {
      button.setAttribute("aria-pressed", String(button.dataset.jump === next.id));
    }
  };
  const select = (event: MouseEvent) => {
    const button = event.currentTarget;
    if (!(button instanceof HTMLButtonElement)) return;
    const shot = chapters.find((chapter) => chapter.id === button.dataset.jump);
    if (!shot) return;
    const still = stage.hasAttribute("data-still");
    if (still || !stage.hasAttribute("data-loaded")) {
      show(shot);
      const cover = hardwareCover(portrait.matches, shot);
      if (movie.getAttribute("poster") !== cover) movie.poster = cover;
    }
    if (still) return;
    const bounds = track.getBoundingClientRect();
    const inset = parseFloat(getComputedStyle(stage).top) || 0;
    const distance = (bounds.height - stage.offsetHeight) * filmTravel;
    window.scrollBy({ top: bounds.top - inset + (distance * shot.preview) / lastFrame, behavior: "instant" });
  };
  for (const button of buttons) button.addEventListener("click", select);
  return {
    poster: () => hardwareCover(portrait.matches, current),
    beforeSeek,
    clear,
    sync(frame: number) {
      show(chapterAt(frame));
      // On rotation a newly loaded video at time zero still paints its poster
      // until the first seek, even after loadeddata has fired.
      if (frame === 0) {
        const opening = hardwareCover(portrait.matches);
        if (movie.getAttribute("poster") !== opening) movie.poster = opening;
      }
      dissolve();
    },
    disconnect() {
      clear();
      for (const button of buttons) button.removeEventListener("click", select);
    },
  };
}
