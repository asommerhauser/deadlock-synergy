import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { VideoTest } from "./bench/VideoTest";
import "./styles.css";

// ?auto runs the video test (bench/VideoTest.tsx), ?test opens it.
const params = new URLSearchParams(location.search);
createRoot(document.getElementById("root")!).render(params.has("auto") || params.has("test") ? <VideoTest /> : <App />);
