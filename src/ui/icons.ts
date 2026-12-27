/** Local line icons share a 24-unit grid. No icon fonts or network requests. */
const paths: Record<string, string> = {
  outline: "M3 5h2v2H3zM3 11h2v2H3zM3 17h2v2H3zM9 6h12M9 12h9M9 18h11",
  history: "M3.5 4v6h6M4 10a8.4 8.4 0 1 1 1 7M12.5 7.5v5l3.5 2",
  file: "M3 4.5Q7 2 12 5q5-3 9-.5v15q-4-2.5-9 .5-5-3-9-.5zM12 5v15M6 9q1.5-.7 3 0M6 12.5q1.5-.7 3 0M15 9q1.5-.7 3 0",
  settings: "M2.5 9V4H16v5M5 4c4 0 4 0 4 4v9q0 3-3.5 3M13 4q-4 0-4 4M5 20h7M14 13v-2h8v2M18 11v9m-2 0h4",
  previous: "M15 6l-6 6 6 6",
  next: "M9 6l6 6-6 6",
  down: "M6 9l6 6 6-6",
  plus: "M5 12h14 M12 5v14",
  close: "M6 6l12 12 M18 6L6 18",
  expand: "M3.5 14.5v6h6m-6 0 7-7M20.5 9.5v-6h-6m6 0-7 7",
  code: "M7 6l-5 6 5 6 M17 6l5 6-5 6 M14 3l-4 18",
  bold: "M5 4h8a3.8 3.8 0 0 1 0 7.6H8M8 4v16m0-8.4h6a4.2 4.2 0 0 1 0 8.4H5",
  function: "M15 5c-2-2-5-1-6 3l-2 9c-.6 3-2 4-4 3 M5 10h7 M14 13l6 7 M14 20l6-7",
  undo: "M4 5v6h6 M4 11c6-8 17-5 17 7",
  redo: "M20 5v6h-6 M20 11C14 3 3 6 3 18",
  preview: "M2 12Q12-4 22 12Q12 28 2 12Z M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  forward: "M4 12h16 M14 6l6 6-6 6",
  upload: "M12 16V3 M6 9l6-6 6 6 M4 15v5h16v-5",
  download: "M12 3v13 M6 10l6 6 6-6 M4 15v5h16v-5",
  sync: "M20.2 3.7v5.5h-5.5m-11 11v-5.5h5.5M20 9a8.4 8.4 0 0 0-15.7-.6M4 15a8.4 8.4 0 0 0 15.7.6",
  page: "M3 4.7h18v14.6H3z M6.5 9h8M6.5 12h5M6.5 15h4M14 15l1.5-3 1.5 1 1.5-3",
  copy: "M8 8h13v13H8z M4 16H3V3h13v1",
  write: "M2.5 3.5h19M4 3.5v13h16v-13M12 16.5v4M8.5 21l3.5-1 3.5 1M12 7v6m-3-3 3 3 3-3",
  sample: "M8.5 2.5h7m-6 0v7L3.6 19c-.7 1.3 0 2.5 1.7 2.5h13.4c1.7 0 2.4-1.2 1.7-2.5l-5.9-9.5v-7M7.4 13q2.5-1 4.6.3t5 .3M9 17.8h.2m4-1.5h.2",
};

export function mountIcons(): void {
  const ns = "http://www.w3.org/2000/svg";
  for (const icon of document.querySelectorAll<HTMLElement>("[data-icon]")) {
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", paths[icon.dataset.icon!]);
    svg.append(path);
    icon.append(svg);
  }
}
