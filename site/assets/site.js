function selectCommand(command, status) {
  const selection = window.getSelection();

  if (!selection) {
    status.textContent =
      "Copy is unavailable. Select the command and copy it manually.";
    return;
  }

  const range = document.createRange();
  range.selectNodeContents(command);
  selection.removeAllRanges();
  selection.addRange(range);
  status.textContent =
    "The command is selected. Copy it with your keyboard or selection menu.";
}

function enhanceCopyButtons() {
  const buttons = document.querySelectorAll("[data-copy-target]");

  for (const button of buttons) {
    const command = document.getElementById(button.dataset.copyTarget);
    const status =
      document.getElementById(button.dataset.copyStatus ?? "") ??
      button.closest(".command")?.querySelector(".copy-status");

    if (!command || !status) {
      continue;
    }

    const originalLabel = button.textContent.trim();
    button.hidden = false;
    button.addEventListener("click", async () => {
      const commandText = command.textContent.trim();

      if (!commandText) {
        return;
      }

      button.textContent = originalLabel;

      try {
        if (!navigator.clipboard?.writeText) {
          selectCommand(command, status);
          return;
        }

        await navigator.clipboard.writeText(commandText);
        button.textContent = "Copied";
        status.textContent = "Command copied to clipboard.";
      } catch {
        selectCommand(command, status);
      }
    });
  }
}

enhanceCopyButtons();
