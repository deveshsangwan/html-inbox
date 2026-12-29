// The walkthrough and both illustrations share the easing functions in landing.js.
function makeIllustration(canvas, art) {
  const ctx = canvas.getContext("2d", { alpha: false });
  const ink = "#14191d",
    cream = "#fffaed",
    blue = "#283ec2";
  const phase = (t, a, b) => clamp((t - a) / (b - a));
  const cubic = (a, b, c, d, u) =>
    a * (1 - u) ** 3 + 3 * b * u * (1 - u) ** 2 + 3 * c * u * u * (1 - u) + d * u ** 3;
  const tail = (t, a, b) => 1 - Math.pow(1 - phase(t, a, b), 4);

  function layer(fn) {
    ctx.save();
    fn();
    ctx.restore();
  }

  function fade(p, fn) {
    if (p > 0)
      layer(() => {
        ctx.globalAlpha *= clamp(p);
        fn();
      });
  }

  function move(x, y, deg, scale, fn) {
    layer(() => {
      ctx.translate(x, y);
      ctx.rotate((deg * Math.PI) / 180);
      ctx.scale(scale, scale);
      fn();
    });
  }

  function box(x, y, w, h, fill, r = 0, edge = null, lw = 2) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  }

  function dot(x, y, r, col) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 7);
    ctx.fill();
  }

  function path(d, col, fill = null, lw = 3) {
    const p = new Path2D(d);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill(p);
    }
    if (col) {
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.stroke(p);
    }
  }

  function type(txt, x, y, size, col = ink, align = "left", font = "Barlow Semi Condensed") {
    ctx.fillStyle = col;
    ctx.font = "600 " + size + 'px "' + font + '", sans-serif';
    ctx.textAlign = align;
    ctx.fillText(txt, x, y);
    return ctx.measureText(txt).width;
  }

  function shadow(blur, y = 10, col = "#0003") {
    ctx.shadowColor = col;
    ctx.shadowOffsetY = y;
    ctx.shadowBlur = blur;
  }

  function image(name, x, y, w, h) {
    const img = art[name];
    ctx.drawImage(img, x, y, w, h ?? (w * img.height) / img.width);
  }

  function logo(x, y, size, col = ink) {
    move(x, y, 0, size / 24, () => path("M2 3H22V21H2Z M2 12H8L10 15H14L16 12H22", col, null, 2.5));
  }

  function mark(t, d, color, w = 5) {
    const length = 1600;
    layer(() => {
      ctx.setLineDash([length * clamp(t), length]);
      path(d, color, null, w);
    });
  }

  function archive(t) {
    const open = during(t, 0.28, 1.42),
      spot = during(t, 2.52, 3.51),
      read = during(t, 4.08, 5.05),
      fold = during(t, 6.93, 7.96);
    const spread = open * (1 - fold),
      selected = spot * (1 - fold),
      zoom = read * (1 - fold);
    box(0, 0, 1200, 720, blue);
    const captions = ["Which report was it?", "The one with the orange chart.", "Slow query audit"];
    const a = during(t, 1.7, 2.1),
      b = during(t, 4.13, 4.64);
    for (const [idx, opacity] of [1 - a + fold, a * (1 - b), b * (1 - fold)].entries()) {
      const k = clamp(opacity * 2 - 0.99);
      fade(k, () => type(captions[idx], 600, 104 - 20 * (1 - k), 65, cream, "center"));
    }
    const base = 666 + 430 * spread + 190 * selected;
    move(600, base, 0, 1, () => {
      layer(() => {
        shadow(35, 12, "#12145477");
        path("M-297 0V-333Q-297 -348 -280 -348H-123L-90 -316H282Q297 -316 297 -299V0Z", null, "#e6a52b");
      });
    });
    const pages = ["queue", "tokens", "migration", "bundle", "slowquery"];
    for (let i = 0; i < 5; i++) {
      const k = [-2, 2, -1, 1, 0][i],
        s = spread;
      const stagger = tail(t, 0.3 + 0.09 * i, 1.6 + 0.07 * i) * (1 - fold);
      const x = 600 + k * (210 * stagger + 67 * selected);
      let y = 448 - 78 * stagger + 30 * k * k * stagger + selected * (k === 0 ? 27 : 155);
      const width = 296 + 62 * stagger + (k === 0 ? 63 * selected : 0);
      if (k === 0) y = mix(y, 420, zoom);
      const angle = k * (1.2 + 8.5 * stagger + 4 * selected) + Math.sin(t * 4 + i) * 0.7 * s * (1 - selected);
      fade(k === 0 ? 1 : 1 - 0.6 * selected, () =>
        move(x, y, angle, 1, () => {
          const w = k === 0 ? mix(width, 848, zoom) : width,
            h = k === 0 ? mix(width * 1.24, 508, zoom) : width * 1.24;
          layer(() => {
            shadow(24, 16, "#060a4377");
            box(-w / 2 - 8, -h / 2 - 8, w + 16, h + 16, cream, 7);
          });
          box(-w / 2, -h / 2, w, h, "#fff", 3);
          ctx.clip();
          image(pages[i], -w / 2, -h / 2, w);
        }),
      );
    }
    if (selected > 0 && zoom < 1)
      fade(selected * (1 - zoom) * (1 - clamp(fold * 7)), () =>
        move(600, 397, 0, 1, () => {
          mark(
            phase(t, 3.15, 3.88),
            "M-211 -92 Q-228 -165 -118 -190 Q188 -223 212 -145 Q236 -30 74 -28 Q-202 -15 -211 -109 L-200 -148",
            "#ffef87",
            7,
          );
        }),
      );
    move(600, base + 110 * spread, 0, 1, () => {
      layer(() => {
        shadow(15, -7, "#14226a30");
        path(
          "M-329 -203Q-332 -220 -314 -220H314Q332 -220 329 -203L299 -10Q297 4 282 4H-282Q-297 4 -299 -10Z",
          null,
          "#ffcf61",
        );
      });
      logo(-166, -131, 53, "#172659");
      type("HTML Inbox", -91, -83, 64, "#172659");
    });
  }

  function phone(t) {
    const pine = "#073d35",
      mint = "#e1f5e5",
      green = "#28ac79",
      light = "#f7fff9";
    const came = during(t, 0.25, 1),
      travel = during(t, 1.52, 3.83),
      received = during(t, 3.7, 4.2),
      zoom = during(t, 4.62, 5.67),
      reset = during(t, 7.16, 8);
    const arrive = received * (1 - reset),
      close = zoom * (1 - reset);
    box(0, 0, 1200, 720, mint);
    for (let j = 0; j < 17; j++) for (let i = 0; i < 31; i++) dot(i * 40, j * 40 + 40, 1.5, "#bedec9");
    fade(1 - clamp(close * 2), () => {
      type("Agent on my server", 68, 96, 54, pine);
      type("Report on my phone", 1132, 96, 54, pine, "right");
      const route = "M316 432 C465 432 427 313 581 313 S716 433 878 433";
      layer(() => {
        ctx.setLineDash([6, 13]);
        path(route, "#76ad96", null, 5);
      });
      fade(1 - reset, () => mark(travel * 0.395, route, green, 6));
      move(606, 569, 0, 1, () => {
        box(-158, -48, 316, 70, light, 35, pine, 3);
        for (let m = 0; m < 9; m++)
          dot(
            -117 + (m % 3) * 13,
            -26 + Math.floor(m / 3) * 13,
            5,
            [3, 4, 5, 7].includes(m) ? pine : "#8ab6a3",
          );
        type("Tailscale Serve", -63, 0, 35, pine);
      });
      move(236, 427, 0, 1, () => {
        layer(() => {
          ctx.scale(1, 0.28);
          dot(0, 336, 174, "#b0d6be");
        });
        for (let i = 0; i < 3; i++) {
          move(0, 34 - 76 * i + (i === 2 ? -6 * Math.sin(Math.PI * came) : 0), 0, 1, () => {
            path("M-161 -50L-11 -112Q0 -116 11 -112L161 -50V16L0 83L-161 16Z", pine, "#99d6b6", 5);
            path("M0 16L161 -50V16L0 83Z", pine, "#4ca485", 4);
            path("M-161 -50L0 16L161 -50L0 -116Z", pine, light, 5);
            for (let j = 0; j < 7; j++)
              path("M" + (40 + j * 13) + " " + (16 - j * 5.3) + "v28", pine, null, 4);
            for (let j = 0; j < 3; j++)
              dot(-129 + j * 22, -4 + j * 9, 6, j === 0 && t < 4 ? "#fff09d" : pine);
          });
        }
        move(0, -168, 0, 1, () => {
          ctx.transform(0.96, 0.39, -0.96, 0.39, 0, 0);
          logo(-37, -37, 74, pine);
        });
      });
    });
    move(mix(961, 852, close), mix(402, 540, close), 0, 1 + 0.83 * close, () => {
      layer(() => {
        shadow(0, 12, "#93c8aa");
        box(-132, -248, 270, 504, pine, 43);
      });
      box(-135, -254, 270, 506, pine, 43);
      box(-125, -244, 250, 486, light, 34);
      layer(() => {
        ctx.clip();
        logo(-104, -184, 22, pine);
        type("HTML Inbox", -71, -164, 26, pine);
        box(-103, -145, 207, 2, "#b8d8c8");
        fade(1 - arrive, () => {
          move(-32, -40, 0, 1, () => logo(0, 0, 64, "#a0c7b6"));
        });
        fade(arrive, () => {
          type("Slow query audit", -104, -105, 27, pine);
          image("slowquery", -105, -84 + 21 * (1 - arrive), 210);
        });
      });
      box(-37, -231, 74, 20, pine, 23);
      box(-37, 219, 74, 6, pine, 3);
    });
    if (t < 4.23)
      fade(came * (1 - received), () => {
        const u = travel * 2;
        const x = u < 1 ? cubic(267, 465, 427, 581, u) : cubic(581, 735, 716, 958, u - 1);
        const y = u < 1 ? cubic(261, 237, 304, 313, u) : cubic(313, 322, 433, 433, u - 1);
        move(x, y - 40 * Math.sin(travel * Math.PI), -8 + 16 * travel, 1 - 0.53 * received, () => {
          layer(() => {
            shadow(24, 10, "#09352540");
            box(-100, -119, 200, 238, "white", 9, pine, 4);
          });
          box(-92, -111, 184, 222, pine, 3);
          ctx.clip();
          image("slowquery", -92, -111, 184);
        });
      });
    fade(clamp(close * 2 - 1), () => {
      logo(78, 178, 40, pine);
      type("HTML Inbox", 136, 214, 42, pine);
      type("The same report,", 76, 339, 68, pine);
      type("away from home.", 76, 427, 68, pine);
      mark(phase(t, 5.62, 6.22), "M80 456Q241 440 508 456", green, 8);
    });
  }
  const draw = canvas.closest("figure").dataset.animation === "archive" ? archive : phone;
  return (t) => {
    ctx.setTransform(canvas.width / 1200, 0, 0, canvas.height / 720, 0, 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    layer(() => draw(t));
  };
}

// Play each illustration once when it comes into view. The full videos remain opt-in.
function enhanceFilm(figure, images) {
  const video = figure.querySelector("video");
  const motion = figure.querySelector(".motion");
  const movie = figure.querySelector(".movie");
  const canvas = figure.querySelector("canvas");
  if (!video.paused) {
    return;
  }

  const draw = makeIllustration(canvas, images);
  const original = movie.innerHTML;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const still = figure.dataset.animation === "archive" ? 2.49 : 4.4;
  let playing = !reduced.matches;
  let visible = false;
  let seconds = 0;
  let frame;
  let last;

  function tick(now) {
    seconds += Math.min(0.06, (now - last) / 1000);
    last = now;

    if (seconds >= 8) {
      seconds = 0;
      playing = false;
      draw(still);
      update();
      return;
    }

    draw(seconds);
    frame = requestAnimationFrame(tick);
  }

  function update() {
    cancelAnimationFrame(frame);
    motion.textContent = playing ? "Ⅱ" : seconds ? "▶" : "↻";
    motion.setAttribute(
      "aria-label",
      playing ? "Pause animation" : seconds ? "Resume animation" : "Replay animation",
    );

    if (visible && playing && video.hidden && !document.hidden) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }

  motion.addEventListener("click", () => {
    playing = !playing;
    update();
  });

  movie.addEventListener("click", () => {
    const showVideo = video.hidden;
    video.hidden = !showVideo;
    canvas.hidden = motion.hidden = showVideo;

    if (showVideo) {
      movie.textContent = "← Back to animation";
      document.querySelectorAll("video").forEach((other) => other.pause());
      video.play().catch(() => {
        /* Native playback controls remain available. */
      });
    } else {
      video.pause();
      movie.innerHTML = original;
    }

    update();
  });

  const visibility = new IntersectionObserver(
    (entries) => {
      const entry = entries.at(-1);
      const isVisible = entry.intersectionRatio >= 0.72 || entry.intersectionRect.height >= innerHeight * 0.8;

      if (!entry.isIntersecting) {
        video.pause();
      }

      if (visible !== isVisible) {
        visible = isVisible;
        update();
      }
    },
    // Short windows can fill up between 50% and 72% of the artwork. Include
    // intermediate crossings as well as the normal 72% trigger (18/25).
    { threshold: Array.from({ length: 26 }, (_, index) => index / 25) },
  );

  reduced.addEventListener("change", () => {
    playing = !reduced.matches;
    seconds = 0;
    draw(still);
    update();
  });
  document.addEventListener("visibilitychange", update);
  draw(still);
  video.hidden = true;
  canvas.hidden = movie.hidden = motion.hidden = false;
  update();
  visibility.observe(figure.querySelector(".surface"));
}

async function setupIllustrations() {
  if (!window.IntersectionObserver || !window.CanvasRenderingContext2D?.prototype.roundRect) {
    return;
  }

  const images = {};
  await Promise.all(
    ["queue", "tokens", "migration", "bundle", "slowquery"].map(async (name) => {
      const image = new Image();
      image.src = "assets/samples/" + name + ".webp";
      await image.decode();
      images[name] = image;
    }),
  );
  await document.fonts.ready;

  for (const figure of document.querySelectorAll("[data-animation]")) {
    enhanceFilm(figure, images);
  }
}

setupIllustrations().catch(() => {
  /* Keep the original captioned videos if the artwork can't load. */
});
