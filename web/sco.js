"use strict";

const form = document.querySelector("#lot-form");
const lookup = document.querySelector("#lookup");
const status = document.querySelector("#status");
const observation = document.querySelector("#observation");
const lotCard = document.querySelector("#result-lot");
let pendingLookup = null;
window.chronosLotSelection = null;

function publishSelection(detail) {
  window.chronosLotTouched = true;
  window.chronosLotSelection = detail;
  document.dispatchEvent(new CustomEvent("lot-selection", { detail }));
}

function clearLookup() {
  pendingLookup?.abort();
  pendingLookup = null;
  lookup.disabled = false;
  observation.hidden = lotCard.hidden = true;
  for (const id of ["quantity", "expiry", "lot-id", "policy", "source"]) {
    document.getElementById(id).textContent = "";
  }
  publishSelection(null);
}

form.addEventListener("input", () => {
  clearLookup();
  status.textContent = "Filters changed. Select Find eligible lot to apply them.";
});

function updateResult(result) {
  const { lot, source, product, location, excludeThrough } = result;
  status.textContent = lot
    ? `One eligible lot recommended for ${product}.`
    : `No eligible lot found for ${product} at ${location}.`;
  document.querySelector("#policy").textContent =
    `Excludes expiry through ${excludeThrough} (UTC). Eligible lots are ordered by expiry, then lot ID.`;
  document.querySelector("#source").textContent = `Live source: ${source} · ${location} · Scenario date ${result.scenarioDate} UTC`;
  if (lot) {
    document.querySelector("#quantity").textContent = `${lot.quantity} units`;
    document.querySelector("#expiry").textContent = `Expires ${lot.expiresAt.slice(0, 16).replace("T", " ")} UTC`;
    document.querySelector("#lot-id").textContent = lot.id;
    lotCard.hidden = false;
  }
  observation.hidden = false;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearLookup();
  const controller = new AbortController();
  pendingLookup = controller;
  const query = new URLSearchParams(new FormData(form));
  const product = query.get("product");
  query.delete("product");
  lookup.disabled = true;
  status.textContent = "Reading inventory from SCO…";
  try {
    const response = await fetch(`/api/chronos-sco/v1/next-lot/${encodeURIComponent(product)}?${query}`, {
      cache: "no-store", signal: controller.signal
    });
    const value = await response.json();
    if (pendingLookup !== controller) return;
    if (!response.ok) {
      status.textContent = value.error || "The inventory lookup did not complete.";
      return;
    }
    if (!DeskScope.validLot(value)) {
      status.textContent = "The inventory evidence is incomplete or inconsistent. Run the lookup again.";
      return;
    }
    if (value.product.toUpperCase() !== product.toUpperCase() ||
        value.location.toUpperCase() !== query.get("location").toUpperCase() ||
        value.scenarioDate !== query.get("date")) {
      status.textContent = "The response did not match the filters. Run the lookup again.";
      return;
    }
    const applied = Object.freeze({ product: value.product, location: value.location, date: value.scenarioDate });
    updateResult(value);
    const url = new URL(window.location.href);
    url.search = new URLSearchParams(applied);
    window.history.replaceState(window.history.state, "", url);
    publishSelection(Object.freeze({...applied,expires:value.lot?.expiresAt?.slice(0,10) || null}));
  } catch {
    if (pendingLookup !== controller) return;
    observation.hidden = lotCard.hidden = true;
    status.textContent = "Chronos could not complete the lookup. Check the local service and try again.";
  } finally {
    if (pendingLookup === controller) {
      pendingLookup = null;
      lookup.disabled = false;
    }
  }
});

const drill = new URLSearchParams(window.location.search);
if (drill.has("product")) {
  for (const field of ["product", "location", "date"]) {
    if (drill.has(field)) document.getElementById(field).value = drill.get(field);
  }
  if (form.checkValidity()) form.requestSubmit();
}

