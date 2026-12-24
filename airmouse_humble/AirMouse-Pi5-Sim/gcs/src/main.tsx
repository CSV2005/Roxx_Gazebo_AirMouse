import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import Engineering from "./App";
import AirMouse from "./components/AirMouse";
const App = location.search === "?workspace=engineering" ? Engineering : AirMouse;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
