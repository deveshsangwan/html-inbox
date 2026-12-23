const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function clamp(value) {
  return Math.min(1, Math.max(0, value));
}

function mix(from, to, amount) {
  return from + (to - from) * amount;
}

function ease(amount) {
  return amount * amount * (3 - 2 * amount);
}

/** How far `time` has moved through a span, eased at both ends. */
function during(time, start, end) {
  return ease(clamp((time - start) / (end - start)));
}

/** Calls `update` with 0 to 1 over `duration` and returns a function that stops it. */
function animate(duration, update) {
  const startedAt = performance.now();
  let frame = requestAnimationFrame(function step(now) {
    const progress = clamp((now - startedAt) / duration);
    update(progress);

    if (progress < 1) {
      frame = requestAnimationFrame(step);
    }
  });

  return () => cancelAnimationFrame(frame);
}

function onceVisible(element, threshold, callback) {
  // On a short screen a tall element can never show the whole share asked for.
  const isShown = ({ boundingClientRect, intersectionRect }) => {
    const needed = Math.min(boundingClientRect.height * threshold, window.innerHeight * 0.8);

    return intersectionRect.height > 0 && intersectionRect.height >= needed;
  };
  const steps = Array.from({ length: 21 }, (_, index) => (threshold * index) / 20);

  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some(isShown)) {
        return;
      }

      observer.disconnect();
      callback();
    },
    { threshold: steps },
  );
  observer.observe(element);

  return () => observer.disconnect();
}

function enhanceLoupe() {
  const table = document.querySelector("[data-loupe-table]");
  const loupe = table?.querySelector("[data-loupe]");
  const sheet = table?.querySelector(".sheet");
  const resting = sheet?.querySelector("[data-loupe-rest]");

  if (!table || !loupe || !sheet || !resting) {
    return;
  }

  const zoom = 2.6;
  const pagesLandedAfter = 1450;
  const copy = sheet.cloneNode(true);
  copy.querySelectorAll("img").forEach((image) => {
    image.alt = "";
  });
  loupe.append(copy);

  let stopEntrance = () => {};
  let hasArrived = false;

  function place(x, y) {
    const radius = loupe.offsetWidth / 2;
    copy.style.width = `${table.clientWidth}px`;
    loupe.style.transform = `translate(${x - radius}px, ${y - radius}px)`;
    copy.style.transform = `translate(${radius - x * zoom}px, ${radius - y * zoom}px) scale(${zoom})`;
  }

  function show() {
    loupe.hidden = false;
    table.dataset.loupeReady = "";
  }

  function restingPoint() {
    return {
      x: resting.offsetLeft + resting.offsetWidth * 0.5,
      y: resting.offsetTop + resting.offsetHeight * 0.42,
    };
  }

  function rest() {
    const { x, y } = restingPoint();
    place(x, y);
  }

  function finishEntrance() {
    stopEntrance();
    hasArrived = true;
    show();
  }

  function enter() {
    show();
    stopEntrance = animate(1400, (progress) => {
      const { x, y } = restingPoint();
      const travelled = ease(progress);
      const startX = -loupe.offsetWidth / 2;
      place(
        mix(startX, x, travelled),
        mix(table.clientHeight * 0.75, y, travelled),
      );
      hasArrived = progress === 1;
    });
  }

  table.addEventListener("pointermove", (event) => {
    finishEntrance();
    const bounds = table.getBoundingClientRect();
    place(event.clientX - bounds.left, event.clientY - bounds.top);
  });
  table.addEventListener("pointerleave", rest);
  new ResizeObserver(() => {
    if (hasArrived) {
      rest();
    }
  }).observe(table);

  if (reducedMotion.matches) {
    finishEntrance();
    rest();
    return;
  }

  const entrance = setTimeout(enter, pagesLandedAfter);
  stopEntrance = () => clearTimeout(entrance);
}

const publishCommand = `$ html-inbox publish ./report.html \\
    --title "Migration report" \\
    --type report`;

/**
 * Builds one copy of the story scene. `render(time)` draws any moment of it,
 * where whole numbers are the moments the four steps describe.
 */
function createScene(template) {
  const scene = template.content.firstElementChild.cloneNode(true);
  const part = (name) => scene.querySelector(`[data-scene-${name}]`);
  const library = part("library");
  const paper = part("paper");
  const image = part("image");
  const terminal = part("terminal");
  const pointer = part("pointer");
  const pencil = paper.querySelector(".pencil");
  const tiles = [...scene.querySelectorAll("[data-scene-tile]")];

  function render(time) {
    const width = scene.clientWidth;
    const height = scene.clientHeight;

    if (!width) {
      return;
    }

    const unit = width / 100;
    const isNarrow = width < 520;
    const columns = isNarrow ? 2 : 3;
    const margin = unit * (isNarrow ? 4 : 3);
    const top = unit * (isNarrow ? 19 : 13.5);
    const size = (width - margin * (columns + 1)) / columns;
    const rowHeight = size + unit * (isNarrow ? 15 : 9);
    const slot = (index) => ({
      x: margin + (index % columns) * (size + margin),
      y: top + Math.floor(index / columns) * rowHeight,
    });

    const makeRoom = during(time, 0.55, 0.95);
    tiles.forEach((tile, index) => {
      const from = slot(index);
      const to = slot(index + 1);
      tile.style.width = `${size}px`;
      tile.style.transform = `translate(${mix(from.x, to.x, makeRoom)}px, ${mix(from.y, to.y, makeRoom)}px)`;
    });

    const front = slot(0);
    const hasLanded = time > 0.85;
    part("title").style.transform = `translate(${front.x}px, ${front.y + size + unit * 1.1}px)`;
    part("title").style.opacity = during(time, 0.88, 1);
    part("count").textContent = `${hasLanded ? 15 : 14} documents`;
    part("new").style.opacity = Number(hasLanded);

    // Moving in keeps the new page in view while the rest of the library slides past it.
    const moveIn = during(time, 1.3, 1.75);
    const scale = mix(1, isNarrow ? 1.5 : 1.62, moveIn);
    const center = { x: front.x + size / 2, y: front.y + size / 2 };
    const view = {
      x: mix(center.x, width * (isNarrow ? 0.5 : 0.38), moveIn),
      y: mix(center.y, height * 0.5, moveIn),
    };
    library.style.transform = `translate(${view.x - center.x * scale}px, ${view.y - center.y * scale}px) scale(${scale})`;

    const typed = clamp((time + 0.55) / 0.45);
    const bringTerminal = during(time, -0.8, -0.55);
    const dropTerminal = during(time, 0.58, 0.92);
    part("typed").textContent = publishCommand.slice(
      0,
      Math.round(publishCommand.length * typed),
    );
    part("caret").style.opacity = Number(time < 0);
    part("output").style.opacity = Number(time > 0);
    terminal.style.transform = `translateY(${(1 - bringTerminal + dropTerminal) * height}px)`;

    const rise = during(time, 0.28, 0.6);
    const settle = during(time, 0.55, 0.95);
    const open = during(time, 2.5, 2.92);
    const tileSize = size * scale;
    const printed = {
      x: (width - size) / 2,
      y: mix(terminal.offsetTop + unit * 2, terminal.offsetTop - size * 0.72, rise),
    };
    const box = {
      x: mix(printed.x, view.x - tileSize / 2, settle),
      y: mix(printed.y, view.y - tileSize / 2, settle),
      width: tileSize,
      height: tileSize,
    };
    const barHeight = part("reader-bar").offsetHeight;
    const readerHeight = height - barHeight - part("strip").offsetHeight;
    const paperWidth = mix(box.width, width, open);
    const paperHeight = mix(box.height, readerHeight, open);
    paper.style.visibility = time > 0.28 ? "visible" : "hidden";
    paper.style.width = `${paperWidth}px`;
    paper.style.height = `${paperHeight}px`;
    paper.style.transform = `translate(${mix(box.x, 0, open)}px, ${mix(box.y, barHeight, open)}px) rotate(${Math.sin(settle * Math.PI) * -6}deg)`;
    pencil.style.setProperty(
      "--pencil-sweep",
      `${during(time, 0.93, 1.15) * 360}deg`,
    );
    pencil.style.opacity = 1 - during(time, 2.45, 2.55);

    const pointerDepth = mix(0.12, 0.86, during(time, 1.8, 2.3));
    const skimmed = clamp((pointerDepth - 0.15) / 0.7) * (1 - open);
    const read = during(time, 2.98, 3.5) * 0.6;
    const imageHeight =
      (paperWidth * image.naturalHeight) / (image.naturalWidth || 1);
    const hiddenHeight = Math.max(0, imageHeight - paperHeight);
    image.style.transform = `translateY(${-(skimmed + read) * hiddenHeight}px)`;

    const arrive = during(time, 1.4, 1.8);
    const press = during(time, 2.36, 2.43) - during(time, 2.43, 2.5);
    pointer.style.opacity = during(time, 1.38, 1.45) - during(time, 2.6, 2.8);
    pointer.style.transform = `translate(${mix(width * 0.96, box.x + box.width * 0.64, arrive)}px, ${mix(height, box.y + box.height * pointerDepth, arrive)}px) scale(${1 - press * 0.25})`;

    const showReader = during(time, 2.68, 2.95);
    part("reader-bar").style.transform = `translateY(${(showReader - 1) * 101}%)`;
    part("strip").style.transform = `translateY(${(1 - showReader) * 101}%)`;
  }

  return { scene, image, render };
}

/** One scene stays on screen and follows the steps as they scroll past it. */
function pinScene(story, steps, stage, template) {
  const { scene, image, render } = createScene(template);
  const catchUpMilliseconds = 110;
  let shownTime;
  let frame = 0;
  let previousFrameAt = 0;
  story.dataset.pinned = "";
  stage.append(scene);

  function scrolledTime() {
    const middle = window.innerHeight / 2;
    const centers = steps.map((step) => {
      const bounds = step.getBoundingClientRect();
      return bounds.top + bounds.height / 2;
    });
    const passed = centers.findLastIndex((center) => center <= middle);
    const index = Math.min(centers.length - 2, Math.max(0, passed));
    const time =
      index +
      (middle - centers[index]) / (centers[index + 1] - centers[index]);

    return Math.min(steps.length, Math.max(-1, time));
  }

  // Easing toward the scroll position keeps a stepped mouse wheel from looking jerky.
  function follow(now) {
    const target = scrolledTime();
    const elapsed = Math.min(64, now - previousFrameAt);
    previousFrameAt = now;
    shownTime = mix(
      target,
      shownTime ?? target,
      Math.exp(-elapsed / catchUpMilliseconds),
    );
    const isSettled = Math.abs(target - shownTime) < 0.001;

    if (isSettled) {
      shownTime = target;
    }

    render(shownTime);
    frame = isSettled ? 0 : requestAnimationFrame(follow);
  }

  function schedule() {
    if (frame) {
      return;
    }

    previousFrameAt = performance.now();
    frame = requestAnimationFrame(follow);
  }

  const resizing = new ResizeObserver(schedule);
  resizing.observe(scene);
  image.addEventListener("load", schedule);
  window.addEventListener("scroll", schedule, { passive: true });

  return () => {
    cancelAnimationFrame(frame);
    resizing.disconnect();
    window.removeEventListener("scroll", schedule);
    scene.remove();
    delete story.dataset.pinned;
  };
}

/** Small screens and reduced motion get one picture per step instead of a pinned scene. */
function stackScenes(steps, template) {
  const moments = [0.2, 1.25, 2.33, 3];
  const leadIn = 0.95;
  const cleanups = steps.map((step, index) => {
    const { scene, image, render } = createScene(template);
    const moment = moments[index];
    let time = reducedMotion.matches ? moment : moment - leadIn;
    const draw = () => render(time);
    const resizing = new ResizeObserver(draw);
    let stopPlaying = () => {};
    step.append(scene);
    resizing.observe(scene);
    image.addEventListener("load", draw);

    const stopWatching = reducedMotion.matches
      ? () => {}
      : onceVisible(scene, 0.45, () => {
          stopPlaying = animate(2200, (progress) => {
            time = mix(moment - leadIn, moment, progress);
            draw();
          });
        });

    return () => {
      stopWatching();
      stopPlaying();
      resizing.disconnect();
      scene.remove();
    };
  });

  return () => cleanups.forEach((cleanup) => cleanup());
}

function enhanceStory() {
  const story = document.querySelector(".story");
  const stage = story?.querySelector("[data-story-stage]");
  const template = document.getElementById("scene-template");

  if (!story || !stage || !template) {
    return;
  }

  const steps = [...story.querySelectorAll(".story-step")];
  const hasRoom = window.matchMedia("(min-width: 1000px) and (min-height: 600px)");
  let removeScenes = () => {};

  function choosePresentation() {
    removeScenes();
    removeScenes =
      hasRoom.matches && !reducedMotion.matches
        ? pinScene(story, steps, stage, template)
        : stackScenes(steps, template);
  }

  hasRoom.addEventListener("change", choosePresentation);
  reducedMotion.addEventListener("change", choosePresentation);
  choosePresentation();
}

const attempts = {
  read: {
    direction: [1, 0],
    result: "Stopped. A document cannot see the rest of your library.",
  },
  submit: {
    direction: [0, -1],
    result: "Stopped. A document cannot send a form anywhere.",
  },
  fetch: {
    direction: [0, 1],
    result: "Stopped. A document's scripts cannot fetch data.",
  },
};

function enhanceFrame() {
  const frame = document.querySelector("[data-frame]");
  const arena = frame?.querySelector("[data-arena]");
  const controls = frame?.querySelector("[data-escape]");
  const result = controls?.querySelector("[data-escape-result]");

  if (!arena || !controls || !result) {
    return;
  }

  const scuffs = new Map();
  let token;
  let impactTimer;

  function markImpact(name, [x, y], width, height) {
    const mark = scuffs.get(name) ?? document.createElement("span");
    const length = 72;
    const thickness = 5;
    const markWidth = x ? thickness : length;
    const markHeight = x ? length : thickness;
    mark.className = "scuff";
    mark.style.width = `${markWidth}px`;
    mark.style.height = `${markHeight}px`;
    mark.style.transform = `translate(${((x + 1) / 2) * (width - markWidth)}px, ${((y + 1) / 2) * (height - markHeight)}px)`;
    scuffs.set(name, mark);
    arena.append(mark);
  }

  function attempt(button) {
    const name = button.dataset.attempt;
    const { direction, result: message } = attempts[name];
    const [x, y] = direction;
    const { clientWidth: width, clientHeight: height } = arena;
    token?.remove();
    token = document.createElement("span");
    token.className = "token";
    token.textContent = button.textContent;
    arena.append(token);

    const startX = (width - token.offsetWidth) / 2;
    const startY = (height - token.offsetHeight) / 2;
    const at = (amount, scale = "") =>
      `translate(${startX * (1 + x * amount)}px, ${startY * (1 + y * amount)}px) ${scale}`;
    const squash = x ? "scale(0.86, 1.12)" : "scale(1.06, 0.7)";
    const restingPlace = 0.93;
    token.style.transform = at(restingPlace);
    token.style.transformOrigin = `${50 + x * 50}% ${50 + y * 50}%`;
    result.textContent = message;

    if (reducedMotion.matches) {
      markImpact(name, direction, width, height);
      return;
    }

    const duration = 900;
    const impactAt = 0.42;
    token.animate(
      [
        { transform: at(0, "scale(0.5)"), opacity: 0 },
        { transform: at(0), opacity: 1, offset: 0.18, easing: "cubic-bezier(0.6, 0, 1, 0.7)" },
        { transform: at(1), offset: impactAt },
        { transform: at(1, squash), offset: 0.5, easing: "ease-out" },
        { transform: at(restingPlace - 0.1), offset: 0.74, easing: "ease-in-out" },
        { transform: at(restingPlace), opacity: 1 },
      ],
      { duration },
    );
    clearTimeout(impactTimer);
    impactTimer = setTimeout(
      () => markImpact(name, direction, width, height),
      duration * impactAt,
    );
  }

  controls.hidden = false;
  controls.addEventListener("click", (event) => {
    const button = event.target.closest("[data-attempt]");

    if (button) {
      attempt(button);
    }
  });

  new ResizeObserver(() => {
    clearTimeout(impactTimer);
    token?.remove();
    scuffs.forEach((mark) => mark.remove());
  }).observe(arena);
  onceVisible(arena, 0.6, () => {
    if (!token) {
      attempt(controls.querySelector("[data-attempt]"));
    }
  });
}

enhanceLoupe();
enhanceStory();
enhanceFrame();
