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

const publishCommand = `$ html-inbox publish ./report.html \\
    --title "Slow query audit" \\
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

    const typed = mix(0.28, 1, clamp((time + 0.62) / 0.52));
    const bringTerminal = during(time, -0.8, -0.55);
    const dropTerminal = during(time, 0.58, 0.92);
    part("typed").textContent = publishCommand.slice(0, Math.round(publishCommand.length * typed));
    part("caret").style.opacity = Number(time < 0);
    part("output").style.opacity = Number(time > -0.045);
    terminal.style.transform = `translateY(${(1 - bringTerminal + dropTerminal) * height}px)`;

    const rise = during(time, 0.28, 0.6);
    const settle = during(time, 0.55, 0.95);
    const open = during(time, 2.5, 2.76);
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
    pencil.style.setProperty("--pencil-sweep", `${during(time, 0.93, 1.15) * 360}deg`);
    pencil.style.opacity = 1 - during(time, 2.45, 2.55);

    const pointerDepth = mix(0.12, 0.86, during(time, 1.8, 2.3));
    const skimmed = clamp((pointerDepth - 0.15) / 0.7) * (1 - open);
    const read = during(time, 2.72, 2.98) * 0.67;
    const imageHeight = (paperWidth * image.naturalHeight) / (image.naturalWidth || 1);
    const hiddenHeight = Math.max(0, imageHeight - paperHeight);
    image.style.transform = `translateY(${-(skimmed + read) * hiddenHeight}px)`;

    const arrive = during(time, 1.4, 1.8);
    const press = during(time, 2.36, 2.43) - during(time, 2.43, 2.5);
    pointer.style.opacity = during(time, 1.38, 1.45) - during(time, 2.6, 2.8);
    pointer.style.transform = `translate(${mix(width * 0.96, box.x + box.width * 0.64, arrive)}px, ${mix(height, box.y + box.height * pointerDepth, arrive)}px) scale(${1 - press * 0.25})`;

    const showReader = during(time, 2.55, 2.76);
    part("reader-bar").style.transform = `translateY(${(showReader - 1) * 101}%)`;
    part("strip").style.transform = `translateY(${(1 - showReader) * 101}%)`;
  }

  return { scene, image, render };
}

function setupWalkthrough() {
  const story = document.querySelector(".story");
  const stage = story.querySelector(".story-stage");
  const template = document.querySelector("#scene-template");
  const steps = [...story.querySelectorAll(".story-step")];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const narrow = matchMedia("(max-width: 900px)");
  const short = matchMedia("(max-height: 559px)");
  let pinned;
  let staticScenes = [];
  let frame;
  let shown;
  let lastTime;

  function position() {
    // On phones the text moves through the space below the pinned illustration.
    const focus = (innerHeight + (narrow.matches ? stage.clientHeight : 0)) / 2;
    const centers = steps.map((step) => {
      const bounds = step.getBoundingClientRect();
      return bounds.top + bounds.height / 2;
    });
    const index = Math.max(
      0,
      Math.min(
        centers.length - 2,
        centers.findLastIndex((center) => center <= focus),
      ),
    );

    return Math.max(
      -1,
      Math.min(3, index + (focus - centers[index]) / (centers[index + 1] - centers[index])),
    );
  }

  function follow(now) {
    frame = undefined;

    if (!pinned) {
      return;
    }

    const target = position();
    const elapsed = Math.min(64, now - lastTime);
    shown = mix(target, shown ?? target, Math.exp(-elapsed / 100));
    lastTime = now;

    if (Math.abs(target - shown) < 0.001) {
      shown = target;
    } else {
      frame = requestAnimationFrame(follow);
    }

    pinned.render(shown);
  }

  function schedule() {
    if (!pinned || frame !== undefined) {
      return;
    }

    lastTime = performance.now();
    frame = requestAnimationFrame(follow);
  }

  function layout() {
    const stacked = reduced.matches || short.matches;

    if (stacked !== story.classList.contains("stacked") || (!pinned && !staticScenes.length)) {
      story.classList.toggle("stacked", stacked);
      story.querySelectorAll(".scene").forEach((scene) => scene.remove());
      shown = undefined;
      pinned = undefined;
      staticScenes = [];

      if (stacked) {
        staticScenes = steps.map((step, index) => {
          const item = createScene(template);
          step.append(item.scene);
          const paint = () => item.render([0.17, 1.23, 2.31, 3][index]);
          item.image.addEventListener("load", paint);
          return paint;
        });
      } else {
        pinned = createScene(template);
        stage.append(pinned.scene);
        pinned.image.addEventListener("load", schedule);
      }
    }

    staticScenes.forEach((paint) => paint());
    schedule();
  }

  const observer = new ResizeObserver(layout);
  observer.observe(story);
  observer.observe(stage);
  reduced.addEventListener("change", layout);
  short.addEventListener("change", layout);
  narrow.addEventListener("change", layout);
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);

  story.addEventListener("focusin", (event) => {
    if (!pinned || !narrow.matches || !event.target.matches(".story-text :focus-visible")) {
      return;
    }

    const overlap = stage.getBoundingClientRect().bottom + 12 - event.target.getBoundingClientRect().top;
    if (overlap > 0) {
      window.scrollBy(0, -overlap);
    }
  });

  layout();
}

function setupLibrary(dialog) {
  const search = dialog.querySelector("#search");
  const clear = dialog.querySelector("#clear-search");
  const results = dialog.querySelector("#results");
  const samples = dialog.querySelector(".samples");
  const count = dialog.querySelector("#match-count");
  const reader = dialog.querySelector("#reader");
  const back = dialog.querySelector("#back");
  const reports = [
    [
      "slowquery",
      "Slow query audit",
      "An orange chart ranks the slowest queries. The suggested index covers customer_id and status on orders where archived_at is null.",
    ],
    ["queue", "Support queue dashboard", "A breakdown of support requests and response times."],
    ["kitchen", "Kitchen quotes compared", "A side-by-side comparison of kitchen quotes."],
    ["migration", "Migration review", "An illustrated migration report."],
    ["running", "Half marathon plan", "A training schedule for a half marathon."],
    ["lisbon", "Lisbon in four days", "A four-day itinerary for Lisbon."],
  ];
  let selected;
  let scrollPosition;

  for (const [file, title, description] of reports) {
    const button = document.createElement("button");
    const image = new Image();
    image.src = "assets/samples/" + file + ".webp";
    image.alt = "";
    button.append(image, title);
    samples.append(button);

    button.addEventListener("click", () => {
      selected = button;
      scrollPosition = dialog.scrollTop;
      results.hidden = true;
      reader.hidden = false;
      reader.querySelector("h3").textContent = title;
      reader.querySelector("img").src = image.src;
      reader.querySelector("p").textContent = description;
      dialog.scrollTop = 0;
      back.focus({ preventScroll: true });
    });
  }

  function filter() {
    const query = search.value.trim().toLowerCase();
    let matches = 0;

    for (const button of samples.children) {
      button.hidden = !button.textContent.toLowerCase().includes(query);
      if (!button.hidden) {
        matches++;
      }
    }

    clear.hidden = !search.value;
    count.textContent =
      matches === 0
        ? "No reports found. Try “query” or clear the search."
        : matches + (matches === 1 ? " report" : " reports");
  }

  search.addEventListener("input", filter);
  clear.addEventListener("click", () => {
    search.value = "";
    filter();
    search.focus();
  });

  back.addEventListener("click", () => {
    reader.hidden = true;
    results.hidden = false;
    dialog.scrollTop = scrollPosition;
    selected.focus({ preventScroll: true });
  });

  dialog.addEventListener("close", () => {
    reader.hidden = true;
    results.hidden = false;
    search.value = "";
    filter();
  });
  filter();
}

function setupExamples() {
  if (typeof HTMLDialogElement === "undefined" || !HTMLDialogElement.prototype.showModal) {
    return;
  }

  setupLibrary(document.querySelector("#library"));

  for (const link of document.querySelectorAll("[data-example]")) {
    const dialog = document.getElementById(link.dataset.example);
    link.setAttribute("aria-haspopup", "dialog");

    link.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }

      event.preventDefault();
      dialog.showModal();
      dialog.scrollTop = 0;
    });
  }
}

setupExamples();
setupWalkthrough();
