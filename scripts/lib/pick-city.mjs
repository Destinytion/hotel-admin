/*
  Page code that picks "Indore, Madhya Pradesh" in the bill form's city box
  (the place of supply, which a GST bill must have). Run it with a suite's own
  eval; it answers "none" when the format has no city box.
*/
export const PICK_CITY = `(async () => {
  const box = document.getElementById("d-city");
  if (!box) return "none";
  if (box.innerText.includes("Indore, Madhya Pradesh")) return "already";
  box.click();
  for (let i = 0; i < 40; i++) {
    const option = [...document.querySelectorAll("#d-city-options li")].find((li) => li.textContent.trim() === "Indore, Madhya Pradesh");
    if (option) {
      option.click();
      await new Promise((r) => setTimeout(r, 150));
      return "ok";
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return "no option";
})()`;
