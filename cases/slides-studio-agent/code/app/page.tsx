"use client";

/* eslint-disable @next/next/no-img-element -- local Runner previews are dynamic, unoptimized localhost assets */

import {
  ArrowLeft,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Download,
  FileUp,
  GripVertical,
  HardDrive,
  Layers3,
  LoaderCircle,
  Palette,
  PanelsTopLeft,
  Presentation,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Sparkles,
  Tags,
  Trash2,
  Upload,
  User,
  X,
} from "lucide-react";
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

type SlideCategory = "封面" | "内容" | "收尾";

type TagGroups = {
  industry: string[];
  scenario: string[];
  audience: string[];
};

type TagGroupKey = keyof TagGroups;

type ShellSettings = {
  showNavigation: boolean;
  showPageNumber: boolean;
  showOverviewButton: boolean;
  showProgress: boolean;
  branding: {
    mode: "qoder";
    text: string;
  };
};

type VisualStylePreset = "preserve" | "qoder-default";

type AgentModel = string;

type AgentModelOption = {
  value: AgentModel;
  displayName: string;
  description: string;
  isDefault?: boolean;
  isEnabled?: boolean;
  isNew?: boolean;
  isFree?: boolean;
  isReasoning?: boolean;
  isVl?: boolean;
};

type Slide = {
  id: string;
  deckId: string;
  slideNumber: number;
  title: string;
  text: string;
  deck: string;
  section: string;
  category: SlideCategory;
  tags: string[];
  tagGroups: TagGroups;
  sourceType: "pptx" | "html";
  htmlUrl: string;
  imageUrl: string | null;
  previewType: "image" | "html";
  width: number;
  height: number;
  aspectRatio: number;
  conversion?: {
    mode?: "structured-html5" | "native-html5";
    screenshotFallback?: boolean;
    elementCount?: number;
  };
  editorPatches?: EditorPatch[];
};

type EditorPatch = {
  sourceText: string;
  occurrence: number;
  text: string;
  x?: number | null;
  y?: number | null;
  width?: number | null;
  height?: number | null;
  fontSize?: number | null;
};

type EditorComponent = EditorPatch & { id: string };
type EditorInspectorSide = "left" | "right";

type Deck = {
  id: string;
  name: string;
  originalFilename: string;
  status: "queued" | "indexing" | "ready" | "failed";
  slideCount: number | null;
  sizeBytes: number;
  sourceType: "pptx" | "html";
  error?: string | null;
  conversion?: {
    mode?: "structured-html5" | "native-html5";
    screenshotFallback?: boolean;
    orchestration?: string;
  };
};

type AgentMessage = {
  id: string;
  role: "assistant" | "user";
  text: string;
  status?: string;
};

type GenerationResult = {
  message: string;
  summary: string;
  source: string;
  sourceTextIncluded?: boolean;
  slideCount: number;
  appliedEdits: number;
  removedParts?: number;
  addedSlides?: number;
  warnings: string[];
  downloadUrl: string;
  previewUrls: string[];
  previewType?: "html";
  shellSettings?: ShellSettings;
  stylePreset?: VisualStylePreset;
  generatedSlides?: Slide[];
  assemblyOrder?: string[];
  researchSources?: string[];
  webResearch?: { required: boolean; searchCalls: number; fetchCalls: number; sourceCount: number };
};

const DEFAULT_RUNNER_URL = "http://127.0.0.1:4318";
const DEFAULT_SHELL_SETTINGS: ShellSettings = {
  showNavigation: true,
  showPageNumber: true,
  showOverviewButton: true,
  showProgress: true,
  branding: { mode: "qoder", text: "Qoder" },
};
const EMPTY_TAG_GROUPS: TagGroups = { industry: [], scenario: [], audience: [] };
const SLIDE_BATCH_SIZE = 8;
const EDITOR_VIEWPORT = { width: 1600, height: 900 } as const;

function computedTranslate(element: HTMLElement, view: Window) {
  const value = view.getComputedStyle(element).translate;
  if (!value || value === "none") return { x: 0, y: 0 };
  const parts = value.split(/\s+/);
  const x = Number.parseFloat(parts[0] ?? "0");
  const y = Number.parseFloat(parts[1] ?? "0");
  return {
    x: Number.isFinite(x) ? x : 0,
    y: Number.isFinite(y) ? y : 0,
  };
}

function applyViewportEditorLayout(element: HTMLElement, component: EditorPatch, view: Window) {
  const document = element.ownerDocument;
  const viewportWidth = Math.max(1, document.documentElement.clientWidth);
  const viewportHeight = Math.max(1, document.documentElement.clientHeight);

  if (element.dataset.qssEditorOriginalTranslate === undefined) {
    element.dataset.qssEditorOriginalTranslate = element.style.translate;
  }
  element.style.translate = element.dataset.qssEditorOriginalTranslate;

  if (component.fontSize !== null && component.fontSize !== undefined) {
    element.style.fontSize = `${component.fontSize}px`;
  }

  const targetWidth = component.width === null || component.width === undefined
    ? null
    : viewportWidth * component.width / 100;
  const targetHeight = component.height === null || component.height === undefined
    ? null
    : viewportHeight * component.height / 100;
  let localWidth = targetWidth;
  let localHeight = targetHeight;
  for (let pass = 0; pass < 2 && (localWidth !== null || localHeight !== null); pass += 1) {
    if (localWidth !== null) element.style.width = `${Math.max(1, localWidth)}px`;
    if (localHeight !== null) element.style.height = `${Math.max(1, localHeight)}px`;
    const rect = element.getBoundingClientRect();
    if (localWidth !== null && targetWidth !== null && rect.width > 0.01) localWidth *= targetWidth / rect.width;
    if (localHeight !== null && targetHeight !== null && rect.height > 0.01) localHeight *= targetHeight / rect.height;
  }
  if (localWidth !== null) element.style.width = `${Math.max(1, localWidth)}px`;
  if (localHeight !== null) element.style.height = `${Math.max(1, localHeight)}px`;

  if (component.x === null || component.x === undefined || component.y === null || component.y === undefined) return;

  element.style.translate = element.dataset.qssEditorOriginalTranslate;
  const original = computedTranslate(element, view);
  const setOffset = (x: number, y: number) => {
    element.style.translate = `${original.x + x}px ${original.y + y}px`;
  };
  setOffset(0, 0);
  const base = element.getBoundingClientRect();
  setOffset(1, 0);
  const xProbe = element.getBoundingClientRect();
  setOffset(0, 1);
  const yProbe = element.getBoundingClientRect();

  const ax = xProbe.left - base.left;
  const ay = xProbe.top - base.top;
  const bx = yProbe.left - base.left;
  const by = yProbe.top - base.top;
  const screenX = viewportWidth * component.x / 100 - base.left;
  const screenY = viewportHeight * component.y / 100 - base.top;
  const determinant = ax * by - ay * bx;
  const localX = Math.abs(determinant) > 0.0001 ? (screenX * by - screenY * bx) / determinant : screenX;
  const localY = Math.abs(determinant) > 0.0001 ? (screenY * ax - screenX * ay) / determinant : screenY;
  setOffset(
    Number.isFinite(localX) ? localX : screenX,
    Number.isFinite(localY) ? localY : screenY,
  );
  element.style.zIndex = "2147480000";
}
const FALLBACK_AGENT_MODELS: AgentModelOption[] = [
  { value: "auto", displayName: "Auto", description: "自动选择最合适的模型", isDefault: true, isEnabled: true },
  { value: "ultimate", displayName: "Ultimate", description: "最强能力档位", isEnabled: true },
  { value: "performance", displayName: "Performance", description: "高性能档位", isEnabled: true },
  { value: "efficient", displayName: "Efficient", description: "平衡效率档位", isEnabled: true },
  { value: "lite", displayName: "Lite", description: "轻量快速档位", isEnabled: true },
];
const TAG_FILTER_GROUPS: { key: TagGroupKey; label: string }[] = [
  { key: "industry", label: "行业" },
  { key: "scenario", label: "场景" },
  { key: "audience", label: "听众" },
];

function runnerUrl() {
  if (typeof window === "undefined") return DEFAULT_RUNNER_URL;
  const value = new URLSearchParams(window.location.search).get("runnerPort");
  const port = Number(value);
  return Number.isInteger(port) && port >= 1024 && port <= 65535
    ? `http://127.0.0.1:${port}`
    : DEFAULT_RUNNER_URL;
}

function createId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function runnerAsset(relativeUrl: string) {
  return relativeUrl.startsWith("http") ? relativeUrl : `${runnerUrl()}${relativeUrl}`;
}

function sourceLabel(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return url;
  }
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function phaseLabel(phase: string | null) {
  if (phase === "agent_planning") return "Qoder Agent 正在理解要求";
  if (phase === "web_search") return "正在搜索相似网页与案例";
  if (phase === "web_reading") return "正在读取目标页与参考页";
  if (phase === "slide_generation") return "正在把研究结果设计成 Slide";
  if (phase === "html_assembly") return "正在组装 HTML Slides 与播放壳";
  if (phase === "queued") return "任务已排队";
  return "正在联系本地 Runner";
}

function HtmlSlidePreview({ src, title, className = "" }: { src: string; title: string; className?: string }) {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    const frame = frameRef.current;
    if (!host || !frame) return;
    const fit = () => {
      const bounds = host.getBoundingClientRect();
      const scale = Math.min(bounds.width / EDITOR_VIEWPORT.width, bounds.height / EDITOR_VIEWPORT.height);
      frame.style.setProperty("--slide-preview-scale", String(Math.max(0.001, scale)));
    };
    fit();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    observer?.observe(host);
    window.addEventListener("resize", fit, { passive: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);

  return (
    <span className={`html-slide-preview ${className}`.trim()} ref={hostRef}>
      <iframe
        ref={frameRef}
        src={src}
        width={EDITOR_VIEWPORT.width}
        height={EDITOR_VIEWPORT.height}
        title={title}
        sandbox="allow-scripts allow-forms"
        loading="lazy"
        tabIndex={-1}
      />
    </span>
  );
}

function SlidePreview({ slide, title }: { slide: Slide; title?: string }) {
  if (slide.imageUrl) return <img src={runnerAsset(slide.imageUrl)} alt={title ?? `${slide.title} 幻灯片预览`} />;
  return <HtmlSlidePreview src={runnerAsset(slide.htmlUrl)} title={title ?? `${slide.title} HTML 预览`} />;
}

function LazySlidePreview({ slide }: { slide: Slide }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof IntersectionObserver === "undefined") {
      setActive(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setActive(entry.isIntersecting),
      { rootMargin: "720px 0px" },
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  return <div className={`lazy-slide-preview ${active ? "is-active" : ""}`} ref={hostRef}>{active && <SlidePreview slide={slide} />}</div>;
}

function promptRequiresSourceText(prompt: string) {
  const editIntent = /(修改|改动|重写|精简|翻译|润色|替换|删除|删掉|去掉|移除|去除|(?<!转)换成|改成|改为|调整(?=文案|文字|标题|正文)|改(?=文案|文字|标题|正文)|rewrite|edit|translate|shorten|polish|remove|delete)/gi;
  return [...prompt.matchAll(editIntent)].some((match) => {
    const prefix = prompt.slice(Math.max(0, (match.index ?? 0) - 10), match.index ?? 0);
    return !/(?:不|无需|无须|不要|禁止|别|without|no)\s*$/i.test(prefix);
  });
}

export default function Home() {
  const [query, setQuery] = useState("");
  const [activeCollection, setActiveCollection] = useState("all");
  const [activeTag, setActiveTag] = useState<{ group: TagGroupKey; value: string } | null>(null);
  const [libraryMode, setLibraryMode] = useState<"decks" | "slides">("decks");
  const [visibleSlideLimit, setVisibleSlideLimit] = useState(SLIDE_BATCH_SIZE);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [panel, setPanel] = useState<"deck" | "agent">("deck");
  const [deckName, setDeckName] = useState("Qoder HTML Slides");
  const [shellSettings, setShellSettings] = useState<ShellSettings>(DEFAULT_SHELL_SETTINGS);
  const [stylePreset, setStylePreset] = useState<VisualStylePreset>("preserve");
  const [agentModel, setAgentModel] = useState<AgentModel>("auto");
  const [agentModels, setAgentModels] = useState<AgentModelOption[]>(FALLBACK_AGENT_MODELS);
  const [agentModelsLoading, setAgentModelsLoading] = useState(true);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [runnerOnline, setRunnerOnline] = useState(false);
  const [slides, setSlides] = useState<Slide[]>([]);
  const [decks, setDecks] = useState<Deck[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [agentInput, setAgentInput] = useState("");
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentPhase, setAgentPhase] = useState<string | null>(null);
  const [generationResult, setGenerationResult] = useState<GenerationResult | null>(null);
  const [messages, setMessages] = useState<AgentMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "选择整套 Slides 或单张页面，再告诉我听众和目标。我会在本机规划并生成自包含 HTML。",
      status: "所有文件仅保存在本机",
    },
  ]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadDeckName, setUploadDeckName] = useState("");
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [uploadTagInputs, setUploadTagInputs] = useState({ industry: "", scenario: "", audience: "" });
  const [taggingSlide, setTaggingSlide] = useState<Slide | null>(null);
  const [tagInputs, setTagInputs] = useState({ industry: "", scenario: "", audience: "" });
  const [tagSaving, setTagSaving] = useState(false);
  const [previewingSlide, setPreviewingSlide] = useState<Slide | null>(null);
  const [editorDocument, setEditorDocument] = useState("");
  const [editorComponents, setEditorComponents] = useState<EditorComponent[]>([]);
  const [editorStoredPatches, setEditorStoredPatches] = useState<EditorPatch[]>([]);
  const [editorDirtyIds, setEditorDirtyIds] = useState<Set<string>>(new Set());
  const [selectedEditorComponentId, setSelectedEditorComponentId] = useState<string | null>(null);
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorAgentInput, setEditorAgentInput] = useState("");
  const [editorRuntime, setEditorRuntime] = useState(false);
  const [editorScale, setEditorScale] = useState(1);
  const [editorInspectorOpen, setEditorInspectorOpen] = useState(true);
  const [editorInspectorSide, setEditorInspectorSide] = useState<EditorInspectorSide>("right");
  const [draggingSlideId, setDraggingSlideId] = useState<string | null>(null);
  const [dropTargetSlideId, setDropTargetSlideId] = useState<string | null>(null);
  const [deletingDeckId, setDeletingDeckId] = useState<string | null>(null);
  const [mobileBuilderOpen, setMobileBuilderOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const lastSlideLoadScrollY = useRef(0);
  const lastSlideBatchAt = useRef(0);
  const modelPickerRef = useRef<HTMLDivElement | null>(null);
  const agentComposing = useRef(false);
  const editorFrameRef = useRef<HTMLIFrameElement | null>(null);
  const editorCanvasRef = useRef<HTMLDivElement | null>(null);
  const editorDragRef = useRef<{ id: string; startX: number; startY: number; x: number; y: number } | null>(null);
  const editorScanFallbackRef = useRef<number | null>(null);
  const seededSelection = useRef(false);

  useEffect(() => {
    const isDesktop = new URLSearchParams(window.location.search).get("desktop") === "1";
    if (isDesktop) document.documentElement.dataset.desktop = "true";
    return () => { delete document.documentElement.dataset.desktop; };
  }, []);

  useEffect(() => {
    const closeMenu = (event: PointerEvent) => {
      if (!modelPickerRef.current?.contains(event.target as Node)) setModelMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeMenu);
    return () => document.removeEventListener("pointerdown", closeMenu);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setAgentModelsLoading(true);
    void fetch(`${runnerUrl()}/models`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json()) as { models?: AgentModelOption[]; error?: string };
        if (!response.ok || !payload.models?.length) throw new Error(payload.error ?? "无法读取模型列表。");
        const models = payload.models.filter((model) => model?.value && model?.displayName);
        if (!models.length) throw new Error("模型列表为空。");
        setAgentModels(models);
        setAgentModel((current) => models.some((model) => model.value === current && model.isEnabled !== false)
          ? current
          : (models.find((model) => model.isDefault && model.isEnabled !== false)
            ?? models.find((model) => model.isEnabled !== false)
            ?? models[0]).value);
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setAgentModels(FALLBACK_AGENT_MODELS);
      })
      .finally(() => {
        if (!controller.signal.aborted) setAgentModelsLoading(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (editorScanFallbackRef.current !== null) {
      window.clearTimeout(editorScanFallbackRef.current);
      editorScanFallbackRef.current = null;
    }
    if (!previewingSlide) {
      setEditorDocument("");
      setEditorComponents([]);
      setEditorStoredPatches([]);
      setEditorDirtyIds(new Set());
      setSelectedEditorComponentId(null);
      setEditorRuntime(false);
      return;
    }
    const controller = new AbortController();
    setEditorLoading(true);
    setEditorComponents([]);
    setEditorStoredPatches([]);
    setEditorDirtyIds(new Set());
    setSelectedEditorComponentId(null);
    setEditorRuntime(false);
    void fetch(`${runnerUrl()}/library/decks/${encodeURIComponent(previewingSlide.deckId)}/slides/${previewingSlide.slideNumber}/editor`, {
      cache: "no-store",
      signal: controller.signal,
    }).then(async (response) => {
      const payload = (await response.json()) as { document?: string; editorPatches?: EditorPatch[]; runtime?: boolean; error?: string };
      if (!response.ok || !payload.document) throw new Error(payload.error ?? "无法打开 Slide 编辑器。");
      setEditorDocument(payload.document);
      setEditorStoredPatches(payload.editorPatches ?? []);
      setEditorRuntime(Boolean(payload.runtime));
    }).catch((error) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setLibraryError(error instanceof Error ? error.message : String(error));
      setEditorLoading(false);
    });
    return () => controller.abort();
  }, [previewingSlide]);

  const refreshLibrary = useCallback(async (quiet = false) => {
    try {
      const [healthResponse, libraryResponse] = await Promise.all([
        fetch(`${runnerUrl()}/health`, { cache: "no-store" }),
        fetch(`${runnerUrl()}/library`, { cache: "no-store" }),
      ]);
      if (!healthResponse.ok || !libraryResponse.ok) throw new Error("本地 Runner 暂时不可访问。");
      await healthResponse.json();
      const library = (await libraryResponse.json()) as {
        decks?: Deck[];
        slides?: Slide[];
        storage?: { sizeBytes?: number };
      };
      setRunnerOnline(true);
      setDecks(library.decks ?? []);
      setSlides(library.slides ?? []);
      setLibraryError(null);
      if (!seededSelection.current && (library.slides?.length ?? 0) > 0) {
        const available = library.slides ?? [];
        const byDeck = new Map<string, Slide[]>();
        for (const slide of available) {
          const deckSlides = byDeck.get(slide.deckId) ?? [];
          deckSlides.push(slide);
          byDeck.set(slide.deckId, deckSlides);
        }
        const primaryDeck = [...byDeck.values()].sort((a, b) => b.length - a.length)[0] ?? available;
        const preferred = [primaryDeck[0], primaryDeck[2], primaryDeck[7]]
          .filter(Boolean)
          .map((slide) => slide.id);
        setSelectedIds(preferred);
        seededSelection.current = true;
      }
    } catch (error) {
      setRunnerOnline(false);
      if (!quiet) setLibraryError(error instanceof Error ? error.message : String(error));
    } finally {
      setLibraryLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshLibrary();
    const timer = window.setInterval(() => void refreshLibrary(true), 3500);
    return () => window.clearInterval(timer);
  }, [refreshLibrary]);

  const tagFilters = useMemo(() => TAG_FILTER_GROUPS.map(({ key, label }) => {
    const counts = new Map<string, number>();
    for (const slide of slides) {
      for (const tag of new Set((slide.tagGroups ?? EMPTY_TAG_GROUPS)[key])) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return {
      key,
      label,
      items: [...counts.entries()]
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, "zh-CN")),
    };
  }), [slides]);

  const visibleSlides = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const filtered = slides.filter((slide) => {
      const inCollection = activeCollection === "all" || slide.deckId === activeCollection;
      const inTag = !activeTag || (slide.tagGroups ?? EMPTY_TAG_GROUPS)[activeTag.group].includes(activeTag.value);
      const searchable = [slide.title, slide.deck, slide.section, slide.text, ...slide.tags].join(" ").toLowerCase();
      return inCollection && inTag && (!normalizedQuery || searchable.includes(normalizedQuery));
    });
    return [...filtered].sort((a, b) => a.deck.localeCompare(b.deck) || a.slideNumber - b.slideNumber);
  }, [activeCollection, activeTag, query, slides]);

  const visibleDecks = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return decks.filter((deck) => {
      if (activeCollection !== "all" && deck.id !== activeCollection) return false;
      const deckSlides = slides.filter((slide) => slide.deckId === deck.id);
      if (activeTag && !deckSlides.some((slide) => (slide.tagGroups ?? EMPTY_TAG_GROUPS)[activeTag.group].includes(activeTag.value))) return false;
      const searchable = [
        deck.name,
        deck.originalFilename,
        deck.sourceType,
        ...deckSlides.flatMap((slide) => [slide.title, slide.text, ...slide.tags]),
      ].join(" ").toLowerCase();
      return !normalizedQuery || searchable.includes(normalizedQuery);
    });
  }, [activeCollection, activeTag, decks, query, slides]);

  const renderedSlides = visibleSlides.slice(0, visibleSlideLimit);

  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (libraryMode !== "slides" || !sentinel) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      const scrollY = window.scrollY;
      const now = Date.now();
      if (scrollY <= lastSlideLoadScrollY.current + 48 || now - lastSlideBatchAt.current < 850) return;
      lastSlideLoadScrollY.current = scrollY;
      lastSlideBatchAt.current = now;
      setVisibleSlideLimit((current) => Math.min(current + SLIDE_BATCH_SIZE, visibleSlides.length));
    }, { rootMargin: "100px 0px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [libraryMode, visibleSlides.length]);

  const selectedSlides = selectedIds
    .map((id) => slides.find((slide) => slide.id === id))
    .filter((slide): slide is Slide => Boolean(slide));
  const selectedEditorComponent = editorComponents.find((component) => component.id === selectedEditorComponentId) ?? null;

  const indexingCount = decks.filter((deck) => deck.status === "queued" || deck.status === "indexing").length;

  function resetSlideWindow() {
    setVisibleSlideLimit(SLIDE_BATCH_SIZE);
    lastSlideLoadScrollY.current = 0;
    lastSlideBatchAt.current = 0;
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function toggleSlide(id: string) {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  function moveSlide(id: string, direction: -1 | 1) {
    setSelectedIds((current) => {
      const index = current.indexOf(id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function reorderSlide(draggedId: string, targetId: string) {
    if (draggedId === targetId) return;
    setSelectedIds((current) => {
      if (!current.includes(draggedId) || !current.includes(targetId)) return current;
      const next = current.filter((id) => id !== draggedId);
      next.splice(next.indexOf(targetId), 0, draggedId);
      return next;
    });
  }

  function addDeck(deckId: string) {
    const deckSlideIds = slides
      .filter((slide) => slide.deckId === deckId)
      .sort((a, b) => a.slideNumber - b.slideNumber)
      .map((slide) => slide.id);
    setSelectedIds((current) => [...current, ...deckSlideIds.filter((id) => !current.includes(id))]);
  }

  function openDeck(deckId: string) {
    resetSlideWindow();
    setActiveCollection(deckId);
    setLibraryMode("slides");
    setQuery("");
  }

  async function deleteDeck(deck: Deck) {
    if (deletingDeckId) return;
    const deckSlideIds = new Set(slides.filter((slide) => slide.deckId === deck.id).map((slide) => slide.id));
    if (!window.confirm(`确定删除整套「${deck.name}」？将从本机移除 ${deckSlideIds.size || deck.slideCount || 0} 张 Slides 与源文件，且无法恢复。`)) return;
    setDeletingDeckId(deck.id);
    try {
      const response = await fetch(`${runnerUrl()}/library/decks/${encodeURIComponent(deck.id)}`, { method: "DELETE" });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "删除 Deck 失败，请稍后重试。");
      setDecks((current) => current.filter((item) => item.id !== deck.id));
      setSlides((current) => current.filter((slide) => slide.deckId !== deck.id));
      setSelectedIds((current) => current.filter((id) => !deckSlideIds.has(id)));
      setPreviewingSlide((current) => current?.deckId === deck.id ? null : current);
      setTaggingSlide((current) => current?.deckId === deck.id ? null : current);
      if (activeCollection === deck.id) setActiveCollection("all");
      setLibraryError(null);
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error));
    } finally {
      setDeletingDeckId(null);
    }
  }

  function openTagEditor(slide: Slide) {
    const groups = slide.tagGroups ?? EMPTY_TAG_GROUPS;
    setTaggingSlide(slide);
    setTagInputs({
      industry: groups.industry.join("、"),
      scenario: groups.scenario.join("、"),
      audience: groups.audience.join("、"),
    });
  }

  const scanEditorComponents = useCallback(() => {
    const frame = editorFrameRef.current;
    const document = frame?.contentDocument;
    const view = frame?.contentWindow;
    if (!document || !view) return;
    const viewportWidth = Math.max(1, document.documentElement.clientWidth);
    const viewportHeight = Math.max(1, document.documentElement.clientHeight);
    const candidates = [...document.querySelectorAll<HTMLElement>("[data-qss-text],h1,h2,h3,h4,h5,h6,p,li")]
      .filter((element) => element.matches("[data-qss-text]") || !element.closest("[data-qss-text]"));
    const occurrences = new Map<string, number>();
    const components = candidates.flatMap((element, index) => {
      const sourceText = (element.dataset.qssEditorSource ?? element.textContent ?? "").trim().replace(/\s+/g, " ");
      const rect = element.getBoundingClientRect();
      if (!sourceText || sourceText.length > 1000 || rect.width < 8 || rect.height < 5) return [];
      const occurrence = occurrences.get(sourceText) ?? 0;
      occurrences.set(sourceText, occurrence + 1);
      const id = `component-${index}-${occurrence}`;
      element.dataset.qssEditorId = id;
      element.dataset.qssEditorSource = sourceText;
      return [{
        id,
        sourceText,
        occurrence,
        text: (element.textContent ?? sourceText).trim().replace(/\s+/g, " "),
        x: rect.left / viewportWidth * 100,
        y: rect.top / viewportHeight * 100,
        width: rect.width / viewportWidth * 100,
        height: rect.height / viewportHeight * 100,
        fontSize: Number.parseFloat(view.getComputedStyle(element).fontSize) || 16,
      }];
    }).slice(0, 120);
    setEditorComponents(components);
    setSelectedEditorComponentId((current) => current && components.some((item) => item.id === current) ? current : components[0]?.id ?? null);
    setEditorLoading(false);
  }, []);

  useEffect(() => {
    if (!previewingSlide) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPreviewingSlide(null);
    };
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [previewingSlide]);

  useEffect(() => {
    if (!previewingSlide) return;
    const canvas = editorCanvasRef.current;
    if (!canvas) return;
    const fit = () => {
      const rect = canvas.getBoundingClientRect();
      const scale = Math.min(
        Math.max(0.1, (rect.width - 36) / EDITOR_VIEWPORT.width),
        Math.max(0.1, (rect.height - 54) / EDITOR_VIEWPORT.height),
        1.5,
      );
      setEditorScale(scale);
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    observer?.observe(canvas);
    window.addEventListener("resize", fit);
    fit();
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [previewingSlide]);

  useEffect(() => {
    if (!previewingSlide || !editorRuntime) return;
    const handleRuntimeReady = (event: MessageEvent) => {
      if (event.source !== editorFrameRef.current?.contentWindow || event.data?.type !== "qss-slide-ready") return;
      if (editorScanFallbackRef.current !== null) {
        window.clearTimeout(editorScanFallbackRef.current);
        editorScanFallbackRef.current = null;
      }
      window.setTimeout(scanEditorComponents, 100);
    };
    window.addEventListener("message", handleRuntimeReady);
    return () => window.removeEventListener("message", handleRuntimeReady);
  }, [editorDocument, editorRuntime, previewingSlide, scanEditorComponents]);

  function applyEditorComponent(component: EditorComponent) {
    const frame = editorFrameRef.current;
    const element = frame?.contentDocument?.querySelector<HTMLElement>(`[data-qss-editor-id="${component.id}"]`);
    if (!element || !frame?.contentWindow) return;
    element.dataset.qssEditorSource = component.sourceText;
    const currentText = (element.textContent ?? "").trim().replace(/\s+/g, " ");
    if (currentText !== component.text.trim().replace(/\s+/g, " ")) element.textContent = component.text;
    applyViewportEditorLayout(element, component, frame.contentWindow);
  }

  function updateEditorComponent(id: string, changes: Partial<EditorComponent>) {
    setEditorDirtyIds((current) => new Set(current).add(id));
    setEditorComponents((current) => current.map((component) => {
      if (component.id !== id) return component;
      const next = { ...component, ...changes };
      window.requestAnimationFrame(() => applyEditorComponent(next));
      return next;
    }));
  }

  function handleEditorPointerDown(event: ReactPointerEvent<HTMLButtonElement>, component: EditorComponent) {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelectedEditorComponentId(component.id);
    editorDragRef.current = {
      id: component.id,
      startX: event.clientX,
      startY: event.clientY,
      x: component.x ?? 0,
      y: component.y ?? 0,
    };
  }

  function handleEditorPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = editorDragRef.current;
    const stage = event.currentTarget.closest<HTMLElement>(".slide-editor-stage");
    if (!drag || !stage) return;
    const rect = stage.getBoundingClientRect();
    updateEditorComponent(drag.id, {
      x: Math.max(-20, Math.min(98, drag.x + (event.clientX - drag.startX) / rect.width * 100)),
      y: Math.max(-20, Math.min(98, drag.y + (event.clientY - drag.startY) / rect.height * 100)),
    });
  }

  async function saveEditorChanges() {
    if (!previewingSlide || editorSaving) return;
    setEditorSaving(true);
    try {
      const changedPatches: EditorPatch[] = editorComponents
        .filter((component) => editorDirtyIds.has(component.id))
        .map(({ sourceText, occurrence, text, x, y, width, height, fontSize }) => ({ sourceText, occurrence, text, x, y, width, height, fontSize }));
      const changedKeys = new Set(changedPatches.map((patch) => `${patch.sourceText}\u0000${patch.occurrence}`));
      const editorPatches = [
        ...editorStoredPatches.filter((patch) => !changedKeys.has(`${patch.sourceText}\u0000${patch.occurrence}`)),
        ...changedPatches,
      ];
      const response = await fetch(`${runnerUrl()}/library/decks/${encodeURIComponent(previewingSlide.deckId)}/slides/${previewingSlide.slideNumber}/editor`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ editorPatches }),
      });
      const payload = (await response.json()) as { slide?: Slide; error?: string };
      if (!response.ok || !payload.slide) throw new Error(payload.error ?? "Slide 保存失败。");
      setSlides((current) => current.map((slide) => slide.id === payload.slide?.id ? payload.slide : slide));
      setEditorStoredPatches(payload.slide.editorPatches ?? editorPatches);
      setEditorDirtyIds(new Set());
      setPreviewingSlide(payload.slide);
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error));
    } finally {
      setEditorSaving(false);
    }
  }

  async function resetEditorChanges() {
    if (!previewingSlide || editorSaving) return;
    if (!window.confirm("清除这张 Slide 的全部可视化编辑并恢复导入原稿？")) return;
    setEditorSaving(true);
    try {
      const response = await fetch(`${runnerUrl()}/library/decks/${encodeURIComponent(previewingSlide.deckId)}/slides/${previewingSlide.slideNumber}/editor`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ editorPatches: [] }),
      });
      const payload = (await response.json()) as { slide?: Slide; error?: string };
      if (!response.ok || !payload.slide) throw new Error(payload.error ?? "恢复原稿失败。");
      setSlides((current) => current.map((slide) => slide.id === payload.slide?.id ? payload.slide : slide));
      setEditorStoredPatches([]);
      setEditorDirtyIds(new Set());
      setPreviewingSlide(payload.slide);
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error));
    } finally {
      setEditorSaving(false);
    }
  }

  async function runEditorAgent() {
    if (!previewingSlide || !editorAgentInput.trim() || agentBusy) return;
    const prompt = editorAgentInput.trim();
    setEditorAgentInput("");
    await submitAgentPrompt(prompt, [previewingSlide], true);
    const refreshed = slides.find((slide) => slide.id === previewingSlide.id) ?? previewingSlide;
    setPreviewingSlide(null);
    window.setTimeout(() => setPreviewingSlide(refreshed), 0);
  }

  function splitTags(value: string) {
    return [...new Set(value.split(/[、,，\n]/).map((item) => item.trim()).filter(Boolean))].slice(0, 12);
  }

  async function saveTags() {
    if (!taggingSlide || tagSaving) return;
    setTagSaving(true);
    try {
      const tagGroups: TagGroups = {
        industry: splitTags(tagInputs.industry),
        scenario: splitTags(tagInputs.scenario),
        audience: splitTags(tagInputs.audience),
      };
      const response = await fetch(
        `${runnerUrl()}/library/decks/${encodeURIComponent(taggingSlide.deckId)}/slides/${taggingSlide.slideNumber}/tags`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ tagGroups }),
        },
      );
      const payload = (await response.json()) as { slide?: Slide; error?: string };
      if (!response.ok || !payload.slide) throw new Error(payload.error ?? "标签保存失败。");
      const savedSlide = payload.slide;
      setSlides((current) => current.map((slide) => slide.id === savedSlide.id ? savedSlide : slide));
      setTaggingSlide(null);
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error));
    } finally {
      setTagSaving(false);
    }
  }

  async function submitAgentPrompt(explicitPrompt?: string, targetSlides: Slide[] = selectedSlides, editInPlace = false) {
    const prompt = (explicitPrompt ?? agentInput).trim();
    if (!prompt || agentBusy || !targetSlides.length) return;

    const allowSourceText = promptRequiresSourceText(prompt);
    if (allowSourceText && !window.confirm("这次文案微调需要把所选页面的文本发送给 Qoder Agent 进行规划。PPTX、图片和其他页面仍只保存在本机。是否继续？")) {
      return;
    }

    setPanel("agent");
    setGenerationResult(null);
    setMessages((current) => [...current, { id: createId("user"), role: "user", text: prompt }]);
    setAgentInput("");
    setAgentBusy(true);
    setAgentPhase("queued");

    if (!runnerOnline) {
      setMessages((current) => [
        ...current,
        {
          id: createId("assistant"),
          role: "assistant",
          text: "本地 Runner 尚未就绪。启动后即可继续，素材不会离开这台电脑。",
          status: "等待本地环境",
        },
      ]);
      setAgentBusy(false);
      setAgentPhase(null);
      return;
    }

    try {
      const response = await fetch(`${runnerUrl()}/jobs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt,
          deckName,
          selectedSlideIds: targetSlides.map((slide) => slide.id),
          allowSourceText,
          shellSettings,
          stylePreset,
          model: agentModel,
          editInPlace,
        }),
      });
      const payload = (await response.json()) as { error?: string; job?: { id?: string } };
      if (!response.ok || !payload.job?.id) throw new Error(payload.error ?? "本地 Runner 暂时无法接受任务。");

      const jobId = payload.job.id;
      for (let attempt = 0; attempt < 300; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
        const jobResponse = await fetch(`${runnerUrl()}/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" });
        if (!jobResponse.ok) continue;
        const jobPayload = (await jobResponse.json()) as {
          job?: {
            status?: string;
            phase?: string;
            error?: string | null;
            result?: GenerationResult | null;
          };
        };
        setAgentPhase(jobPayload.job?.phase ?? null);
        if (jobPayload.job?.status === "completed" && jobPayload.job.result) {
          const completedResult = jobPayload.job.result;
          setGenerationResult(completedResult);
          if ((completedResult.generatedSlides?.length ?? 0) > 0 || editInPlace) {
            await refreshLibrary(true);
            if (completedResult.assemblyOrder?.length) setSelectedIds(completedResult.assemblyOrder);
          }
          setMessages((current) => [
            ...current,
            {
              id: createId("assistant"),
              role: "assistant",
              text: completedResult.message ?? "本地 Runner 已完成 HTML Slides。",
              status: completedResult.source === "qoder-agent-sdk-local"
                ? "Qoder Agent SDK · 本地执行"
                : "本地 HTML5 组装",
            },
          ]);
          return;
        }
        if (jobPayload.job?.status === "failed") throw new Error(jobPayload.job.error ?? "本地 HTML 生成失败。");
      }
      throw new Error("生成时间超过预期，请检查本地 Runner 状态。");
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          id: createId("assistant"),
          role: "assistant",
          text: error instanceof Error ? error.message : String(error),
          status: "生成未完成",
        },
      ]);
    } finally {
      setAgentBusy(false);
      setAgentPhase(null);
    }
  }

  async function uploadDeck() {
    const requestedDeckName = uploadDeckName.trim();
    if (!uploadFile || !requestedDeckName || uploadBusy) return;
    setUploadBusy(true);
    setUploadStatus(null);
    try {
      const isHtml = /\.html?$/i.test(uploadFile.name);
      const response = await fetch(`${runnerUrl()}/library/decks`, {
        method: "POST",
        headers: {
          "content-type": isHtml
            ? "text/html; charset=utf-8"
            : "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          "x-file-name": encodeURIComponent(uploadFile.name),
          "x-deck-name": encodeURIComponent(requestedDeckName),
          "x-slide-tags": encodeURIComponent(JSON.stringify({
            industry: splitTags(uploadTagInputs.industry),
            scenario: splitTags(uploadTagInputs.scenario),
            audience: splitTags(uploadTagInputs.audience),
          })),
        },
        body: uploadFile,
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "导入失败，请稍后重试。");
      setUploadFile(null);
      setUploadDeckName("");
      setUploadTagInputs({ industry: "", scenario: "", audience: "" });
      setUploadOpen(false);
      resetSlideWindow();
      setLibraryMode("decks");
      setActiveCollection("all");
      await refreshLibrary(true);
    } catch (error) {
      setUploadStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setUploadBusy(false);
    }
  }

  function rebuildAgentWorkspace() {
    setSelectedIds([]);
    setMessages([]);
    setGenerationResult(null);
    setAgentInput("");
    setAgentPhase(null);
    setModelMenuOpen(false);
    setDraggingSlideId(null);
    setDropTargetSlideId(null);
  }

  return (
    <div className="studio-shell">
      <div className="studio-body">
        <aside className="filter-sidebar">
          <div className="sidebar-brand">
            <img className="sidebar-logo" src="/qoder-logo-color.png" alt="" aria-hidden="true" />
            <div className="sidebar-brand-copy">
              <h1><span className="brand-qoder">Qoder</span><span className="brand-product"> Slides Studio</span></h1>
              <p>powered by Qoder Agent SDK</p>
            </div>
          </div>

          <div className="sidebar-primary-row">
            <button className="sidebar-import-button" type="button" onClick={() => setUploadOpen(true)}><Upload size={15} /><span>导入</span></button>
            <div className="sidebar-mode-switch" aria-label="素材层级">
              <button
                className={libraryMode === "decks" ? "is-active" : ""}
                type="button"
                onClick={() => { resetSlideWindow(); setLibraryMode("decks"); setActiveCollection("all"); }}
                aria-label="整套 Slides"
                title="整套 Slides"
              ><Presentation size={15} /></button>
              <button
                className={libraryMode === "slides" ? "is-active" : ""}
                type="button"
                onClick={() => { resetSlideWindow(); setLibraryMode("slides"); setActiveCollection("all"); }}
                aria-label="单张 Slide"
                title="单张 Slide"
              ><PanelsTopLeft size={15} /></button>
            </div>
          </div>
          <label className="sidebar-search">
            <Search size={15} />
            <input value={query} onChange={(event) => { resetSlideWindow(); setQuery(event.target.value); }} placeholder="搜索 Decks 或 Slides…" aria-label="搜索 Slides" />
          </label>
          <section className="sidebar-section sidebar-tag-section">
            <div className="sidebar-label"><span>Slides 标签</span><button type="button" disabled={!activeTag} onClick={() => { resetSlideWindow(); setActiveTag(null); }}>清除</button></div>
            <div className="tag-filter-groups">
              {tagFilters.map((group) => (
                <div className="tag-filter-group" key={group.key}>
                  <span>{group.label}</span>
                  {group.items.length ? (
                    <div className="tag-filter-list">
                      {group.items.map((item) => {
                        const selected = activeTag?.group === group.key && activeTag.value === item.value;
                        return (
                          <button
                            className={selected ? "is-active" : ""}
                            type="button"
                            key={item.value}
                            title={`${item.count} 张 Slides`}
                            onClick={() => { resetSlideWindow(); setActiveTag(selected ? null : { group: group.key, value: item.value }); }}
                          >{item.value}</button>
                        );
                      })}
                    </div>
                  ) : <em>暂无</em>}
                </div>
              ))}
            </div>
          </section>
        </aside>

        <main className="library-workspace">
          <section className="result-toolbar">
            <div className="result-summary">
              {libraryMode === "slides" && activeCollection !== "all" && (
                <button className="result-back" type="button" onClick={() => { resetSlideWindow(); setLibraryMode("decks"); setActiveCollection("all"); }} aria-label="返回 Decks"><ArrowLeft size={13} /> 返回</button>
              )}
              <strong>{libraryMode === "decks" ? visibleDecks.length : visibleSlides.length}</strong><span>{libraryMode === "decks" ? "套 Slides" : "张 Slide"}</span>
              {indexingCount > 0 && <button type="button"><LoaderCircle size={12} className="spin" /> {indexingCount} 个文件转换中</button>}
              {libraryError && <button type="button" onClick={() => void refreshLibrary()}><RefreshCw size={12} /> 重试连接</button>}
            </div>
          </section>

          {libraryMode === "decks" ? (
            <section className="deck-grid">
              {visibleDecks.map((deck) => {
                const deckSlides = slides.filter((slide) => slide.deckId === deck.id).sort((a, b) => a.slideNumber - b.slideNumber);
                const cover = deckSlides[0];
                const selectedCount = deckSlides.filter((slide) => selectedIds.includes(slide.id)).length;
                return (
                  <article className="deck-card" key={deck.id}>
                    <button className="deck-cover" type="button" onClick={() => openDeck(deck.id)} aria-label={`查看 ${deck.name} 的全部页面`}>
                      {cover ? <SlidePreview slide={cover} title={`${deck.name} 封面`} /> : <LoaderCircle size={28} className={deck.status === "failed" ? "" : "spin"} />}
                    </button>
                    <div className="deck-card-copy">
                      <div className="deck-card-title-row">
                        <h2 title={deck.name}>{deck.name}</h2>
                        <div className="deck-card-actions">
                          <button className={selectedCount === deckSlides.length && deckSlides.length ? "is-selected" : ""} type="button" disabled={!deckSlides.length} onClick={() => addDeck(deck.id)}><Plus size={13} /> {selectedCount === deckSlides.length && deckSlides.length ? "已加入" : "整套加入"}</button>
                          <button className="deck-delete-button" type="button" disabled={deletingDeckId !== null} onClick={() => void deleteDeck(deck)} aria-label={`删除整套 ${deck.name}`} title="删除整套 Deck">
                            {deletingDeckId === deck.id ? <LoaderCircle size={13} className="spin" /> : <Trash2 size={13} />}
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </section>
          ) : (
            <section
              className="slide-grid"
              aria-label={`单页素材，已加载 ${renderedSlides.length} / ${visibleSlides.length}`}
            >
              {renderedSlides.map((slide) => {
                const selectedIndex = selectedIds.indexOf(slide.id);
                const selected = selectedIndex >= 0;
                return (
                  <article
                    className={`slide-card ${selected ? "is-selected" : ""}`}
                    key={slide.id}
                  >
                    <button className="slide-card-open" type="button" onClick={() => setPreviewingSlide(slide)} aria-label={`查看 ${slide.title}`}><span className="sr-only">查看 {slide.title}</span></button>
                    <div className="slide-preview"><LazySlidePreview slide={slide} /></div>
                    <div className="slide-card-copy">
                      <div className="slide-card-title-row">
                        <h2 title={slide.title}>{slide.title}</h2>
                        <button className={selected ? "is-selected" : ""} type="button" onClick={(event) => { event.stopPropagation(); toggleSlide(slide.id); }} aria-pressed={selected}>
                          {selected ? <Check size={14} /> : <Plus size={14} />}{selected ? "移除" : "加入"}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
              {visibleSlideLimit < visibleSlides.length && <div className="slide-load-sentinel" ref={loadMoreRef} key="slide-load-sentinel"><LoaderCircle size={16} className="spin" /><span>继续向下滚动加载</span></div>}
            </section>
          )}

          {!(libraryMode === "decks" ? visibleDecks.length : visibleSlides.length) && (
            <div className="empty-state">
              {libraryLoading || indexingCount ? <LoaderCircle size={30} className="spin" /> : <Search size={30} />}
              <h2>{libraryLoading || indexingCount ? "正在转换本地 Slides" : "还没有匹配的素材"}</h2>
              <p>{libraryError ?? (indexingCount ? "HTML 页面会在转换完成后自动出现。" : "导入 PPTX / HTML，或清除当前筛选。")}</p>
            </div>
          )}
        </main>

        <aside className={`builder-panel ${mobileBuilderOpen ? "mobile-open" : ""}`}>
          <div className="builder-tabs">
            <button className={panel === "deck" ? "is-active" : ""} type="button" onClick={() => setPanel("deck")}><Layers3 size={15} /> 组装台 <span>{selectedSlides.length}</span></button>
            <button className={panel === "agent" ? "is-active" : ""} type="button" onClick={() => setPanel("agent")}><Sparkles size={15} /> Agent</button>
            <button className="mobile-close" type="button" onClick={() => setMobileBuilderOpen(false)} aria-label="关闭侧栏"><X size={17} /></button>
          </div>

          {panel === "deck" ? (
            <div className="deck-panel-content">
              <label className="deck-name-field"><span>输出 HTML 文件名</span><input value={deckName} onChange={(event) => setDeckName(event.target.value)} /></label>

              <section className="visual-style-setting" aria-label="Slides 视觉风格">
                <div className="visual-style-heading"><Palette size={14} /><span><strong>视觉风格</strong><small>可保留原页，或统一重组为默认风格</small></span></div>
                <div className="visual-style-options">
                  <button className={stylePreset === "preserve" ? "is-active" : ""} type="button" onClick={() => setStylePreset("preserve")}><span>保留原样</span><small>沿用每页 HTML5 视觉</small></button>
                  <button className={stylePreset === "qoder-default" ? "is-active" : ""} type="button" onClick={() => setStylePreset("qoder-default")}><span>Qoder 默认</span><small>黑底 · 绿点缀 · 网格</small></button>
                </div>
              </section>

              <details className="shell-settings" open>
                <summary><Settings size={14} /><span><strong>Slides 播放壳</strong><small>控制下载 HTML 中显示的组件</small></span><ChevronDown size={13} /></summary>
                <div className="shell-setting-grid">
                  {([
                    ["showNavigation", "翻页按钮"],
                    ["showPageNumber", "页码"],
                    ["showOverviewButton", "Overview 按钮"],
                    ["showProgress", "底部进度条"],
                  ] as const).map(([key, label]) => (
                    <label key={key}><input type="checkbox" checked={shellSettings[key]} onChange={(event) => setShellSettings((current) => ({ ...current, [key]: event.target.checked }))} /><span>{label}</span></label>
                  ))}
                </div>
                <div className="branding-setting">
                  <span>左上角 Branding</span>
                  <div className="branding-options">
                    <button className="is-active" type="button" aria-pressed="true" onClick={() => setShellSettings((current) => ({ ...current, branding: { mode: "qoder", text: "Qoder" } }))}>
                      <span className="branding-option-preview"><img src="/qoder-logo.png" alt="" /></span>
                      <span className="branding-option-copy"><strong>Qoder</strong><small>沿用原 Slides 左上角字标</small></span>
                      <Check size={12} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <p>Overview 始终支持搜索；隐藏按钮后仍可按 O 或 / 打开。</p>
              </details>

              <div className="selected-list">
                {!selectedSlides.length ? (
                  <div className="deck-empty"><Layers3 size={24} /><strong>还没有选择页面</strong><span>从本地素材库添加 Slide</span></div>
                ) : selectedSlides.map((slide, index) => (
                  <div
                    className={`selected-slide ${draggingSlideId === slide.id ? "is-dragging" : ""} ${dropTargetSlideId === slide.id ? "is-drop-target" : ""}`}
                    key={slide.id}
                    draggable
                    onDragStart={(event) => {
                      setDraggingSlideId(slide.id);
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", slide.id);
                    }}
                    onDragEnter={() => setDropTargetSlideId(slide.id)}
                    onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const draggedId = event.dataTransfer.getData("text/plain") || draggingSlideId;
                      if (draggedId) reorderSlide(draggedId, slide.id);
                      setDraggingSlideId(null);
                      setDropTargetSlideId(null);
                    }}
                    onDragEnd={() => { setDraggingSlideId(null); setDropTargetSlideId(null); }}
                  >
                    <GripVertical size={14} className="drag-icon" /><span className="selected-number">{index + 1}</span>
                    <button className="selected-preview" type="button" onClick={() => setPreviewingSlide(slide)} aria-label={`预览 ${slide.title}`} title="点击查看单页"><SlidePreview slide={slide} title="" /></button>
                    <div><strong>{slide.title}</strong><span>{slide.deck} · #{slide.slideNumber}</span></div>
                    <div className="selected-actions">
                      <button type="button" onClick={() => moveSlide(slide.id, -1)} disabled={index === 0} aria-label="上移"><ArrowUp size={12} /></button>
                      <button type="button" onClick={() => moveSlide(slide.id, 1)} disabled={index === selectedSlides.length - 1} aria-label="下移"><ArrowDown size={12} /></button>
                      <button type="button" onClick={() => toggleSlide(slide.id)} aria-label="移除"><X size={12} /></button>
                    </div>
                  </div>
                ))}
              </div>

              <button className="add-more-button" type="button" onClick={() => { resetSlideWindow(); setQuery(""); setActiveCollection("all"); setActiveTag(null); setLibraryMode("slides"); }}><Plus size={15} /> 继续添加页面</button>

              <div className="deck-footer-actions">
                <button className="secondary-action deck-clear-button" type="button" onClick={rebuildAgentWorkspace} disabled={agentBusy || (!selectedSlides.length && !messages.length && !generationResult && !agentInput.trim())} title="清空组装台与 Agent 对话">
                  <RefreshCw size={14} /> 一键清理
                </button>
                <button className="primary-action" type="button" disabled={!selectedSlides.length || agentBusy} onClick={() => void submitAgentPrompt(stylePreset === "qoder-default" ? `按当前顺序组装这 ${selectedSlides.length} 张页面，保留内容并转换成 Qoder 默认视觉风格，不改文案。` : `按当前顺序原样组装这 ${selectedSlides.length} 张页面，保留每页 HTML5 显示效果，不改文案。`)}>
                  {agentBusy ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
                  {agentBusy ? "正在生成" : "生成并下载 HTML"}
                </button>
              </div>
            </div>
          ) : (
            <div className="agent-panel-content">
              <div className="agent-controls">
                <div className="agent-context"><span>当前上下文</span><strong>{selectedSlides.length} 张本地 Slides</strong><button type="button" onClick={() => setPanel("deck")}>查看 <ChevronRight size={12} /></button></div>
              </div>

              <div className="message-list">
                {messages.map((message) => (
                  <div className={`message ${message.role}`} key={message.id}>
                    <div className="message-avatar">{message.role === "assistant" ? <Bot size={14} /> : <User size={14} />}</div>
                    <div className="message-bubble"><p>{message.text}</p>{message.status && <span>{message.status}</span>}</div>
                  </div>
                ))}
                {!messages.some((message) => message.role === "user") && !agentBusy && (
                  <div className="message assistant suggestion-message" aria-label="Agent 对话建议">
                    <div className="message-avatar"><Bot size={14} /></div>
                    <div className="message-bubble suggestion-bubble">
                      <p>你可以从这些提示开始：</p>
                      <div className="suggestion-chips">
                        {["新增一张总结页", "修改当前 Slides 文案", "转换成 Qoder 默认视觉风格", "为 CTO 调整页面顺序"].map((suggestion) => <button key={suggestion} type="button" onClick={() => { if (suggestion.includes("Qoder 默认")) setStylePreset("qoder-default"); setAgentInput(suggestion); }}>{suggestion}<ChevronRight size={11} /></button>)}
                      </div>
                    </div>
                  </div>
                )}
                {agentBusy && <div className="message assistant"><div className="message-avatar"><Bot size={14} /></div><div className="message-bubble is-thinking"><LoaderCircle size={14} className="spin" /> {phaseLabel(agentPhase)}</div></div>}

                {generationResult && (
                  <div className="generation-result">
                    <div className="result-kicker"><Check size={14} /> HTML READY</div>
                    <strong>{deckName}</strong>
                    <p>{generationResult.summary}</p>
                    <div className="result-preview-strip">
                      {generationResult.previewUrls.slice(0, 4).map((url, index) => <HtmlSlidePreview className="result-html-preview" src={runnerAsset(url)} title={`生成结果第 ${index + 1} 页`} key={url} />)}
                      {generationResult.previewUrls.length > 4 && <span>+{generationResult.previewUrls.length - 4}</span>}
                    </div>
                    <div className="result-metrics"><span>{generationResult.slideCount} 页</span><span>{generationResult.addedSlides ?? 0} 张新增</span><span>{generationResult.appliedEdits} 处 HTML 文案微调</span>{(generationResult.removedParts ?? 0) > 0 && <span>{generationResult.removedParts} 处内容删除</span>}<span>{generationResult.stylePreset === "qoder-default" ? "Qoder 默认风格" : "保留原页风格"}</span><span>自包含 HTML5</span></div>
                    {generationResult.webResearch?.required && <div className="result-metrics research-metrics"><span>{generationResult.webResearch.searchCalls} 次网页搜索</span><span>{generationResult.webResearch.fetchCalls} 页读取</span><span>{generationResult.webResearch.sourceCount} 个采用来源</span></div>}
                    {(generationResult.researchSources?.length ?? 0) > 0 && <details className="research-source-list"><summary>网页研究来源 · {generationResult.researchSources?.length}</summary>{generationResult.researchSources?.map((url) => <a href={url} target="_blank" rel="noreferrer" key={url}>{sourceLabel(url)}</a>)}</details>}
                    {generationResult.warnings.length > 0 && <details><summary>查看 {generationResult.warnings.length} 条提示</summary>{generationResult.warnings.map((warning) => <p key={warning}>{warning}</p>)}</details>}
                    <a className="result-download" href={runnerAsset(generationResult.downloadUrl)} download><Download size={16} /> 下载 HTML Slides</a>
                  </div>
                )}
              </div>

              <div className="agent-composer">
                <textarea
                  value={agentInput}
                  onChange={(event) => setAgentInput(event.target.value)}
                  onCompositionStart={() => { agentComposing.current = true; }}
                  onCompositionEnd={() => { agentComposing.current = false; }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !agentComposing.current && event.keyCode !== 229) {
                      event.preventDefault();
                      void submitAgentPrompt();
                    }
                  }}
                  placeholder="让 Agent 新增、修改、排序或统一 Slides 风格…"
                  rows={3}
                />
                <div>
                  <span>文案微调会先确认文本授权 · Enter 发送</span>
                  <div className="agent-composer-actions">
                    <div className="agent-model-picker" ref={modelPickerRef}>
                      <button className="agent-model-trigger" type="button" onClick={() => setModelMenuOpen((open) => !open)} aria-haspopup="listbox" aria-expanded={modelMenuOpen} aria-label="选择 Agent 模型"><Bot size={13} /><span>{agentModels.find((model) => model.value === agentModel)?.displayName ?? agentModel}</span><ChevronDown size={12} /></button>
                      {modelMenuOpen && (
                        <div className="agent-model-menu" role="listbox" aria-label="Agent 模型">
                          <div className="agent-model-menu-heading"><span>所有模型</span><small>{agentModelsLoading ? "正在更新…" : `${agentModels.length} 个`}</small></div>
                          {agentModels.map((model) => (
                            <button className={agentModel === model.value ? "is-active" : ""} type="button" role="option" aria-selected={agentModel === model.value} aria-disabled={model.isEnabled === false} disabled={model.isEnabled === false} key={model.value} onClick={() => { setAgentModel(model.value); setModelMenuOpen(false); }}>
                              <span><strong>{model.displayName}{model.isNew && <em>NEW</em>}</strong><small>{model.value} · {model.description || "Qoder 模型"}</small></span>{agentModel === model.value && <Check size={13} />}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button className="agent-send-button" type="button" onClick={() => void submitAgentPrompt()} disabled={!agentInput.trim() || agentBusy || !selectedSlides.length} aria-label="发送"><Send size={15} /></button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </aside>
      </div>

      <button className="mobile-deck-bar" type="button" onClick={() => setMobileBuilderOpen(true)}><Layers3 size={16} /><span>{selectedSlides.length} 张已选</span><strong>打开工作台</strong><ChevronRight size={15} /></button>

      {previewingSlide && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreviewingSlide(null); }}>
          <section className="assembly-preview-modal slide-editor-modal" role="dialog" aria-modal="true" aria-labelledby="assembly-preview-title">
            <div className="modal-head slide-editor-toolbar">
              <div><span className="eyebrow">Slide {previewingSlide.slideNumber} · 1600 × 900 可视化编辑</span><h2 id="assembly-preview-title">{previewingSlide.title}</h2></div>
              <div className="editor-head-actions">
                <button className={`editor-assembly-action ${selectedIds.includes(previewingSlide.id) ? "is-selected" : ""}`} type="button" onClick={() => toggleSlide(previewingSlide.id)}>{selectedIds.includes(previewingSlide.id) ? <Check size={14} /> : <Plus size={14} />}{selectedIds.includes(previewingSlide.id) ? "已加入组装台" : "加入组装台"}</button>
                <button className="secondary-action" type="button" onClick={() => { openTagEditor(previewingSlide); setPreviewingSlide(null); }}><Tags size={14} /> 标签</button>
                <button className={`secondary-action ${editorInspectorOpen ? "is-active" : ""}`} type="button" onClick={() => setEditorInspectorOpen((open) => !open)}><Settings size={14} /> 属性面板</button>
                <button className="secondary-action" type="button" disabled={editorLoading || editorSaving || (!editorStoredPatches.length && !editorDirtyIds.size)} onClick={() => void resetEditorChanges()}><RefreshCw size={14} /> 恢复原稿</button>
                <button className="secondary-action" type="button" disabled={editorLoading || editorSaving} onClick={() => void saveEditorChanges()}>{editorSaving ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />} 保存</button>
                <button className="icon-button" type="button" onClick={() => setPreviewingSlide(null)} aria-label="关闭编辑器"><X size={18} /></button>
              </div>
            </div>
            <div className="slide-editor-workspace">
              <div className="slide-editor-canvas" ref={editorCanvasRef}>
                <div className="slide-editor-stage-shell" style={{ width: EDITOR_VIEWPORT.width * editorScale, height: EDITOR_VIEWPORT.height * editorScale }}>
                  <div className="slide-editor-stage" style={{ transform: `scale(${editorScale})` }}>
                    {editorDocument && <iframe width={EDITOR_VIEWPORT.width} height={EDITOR_VIEWPORT.height} ref={editorFrameRef} srcDoc={editorDocument} title={`${previewingSlide.title} 编辑画布`} sandbox="allow-scripts allow-same-origin allow-forms" onLoad={() => {
                      if (editorScanFallbackRef.current !== null) window.clearTimeout(editorScanFallbackRef.current);
                      editorScanFallbackRef.current = window.setTimeout(scanEditorComponents, editorRuntime ? 5200 : 240);
                    }} />}
                    <div className="slide-editor-overlay" aria-label="可拖动组件">
                      {editorComponents.map((component) => (
                        <button
                          className={`editor-component-box ${selectedEditorComponentId === component.id ? "is-selected" : ""}`}
                          type="button"
                          key={component.id}
                          aria-label={`移动组件：${component.text}`}
                          style={{ left: `${component.x ?? 0}%`, top: `${component.y ?? 0}%`, width: `${component.width ?? 10}%`, height: `${component.height ?? 5}%` }}
                          onClick={() => setSelectedEditorComponentId(component.id)}
                          onPointerDown={(event) => handleEditorPointerDown(event, component)}
                          onPointerMove={handleEditorPointerMove}
                          onPointerUp={(event) => { editorDragRef.current = null; event.currentTarget.releasePointerCapture(event.pointerId); }}
                          onPointerCancel={() => { editorDragRef.current = null; }}
                        ><span>{component.text.slice(0, 20)}</span></button>
                      ))}
                    </div>
                    {editorLoading && <div className="editor-loading"><LoaderCircle size={22} className="spin" /> 正在识别页面组件…</div>}
                  </div>
                </div>
                <div className="editor-canvas-status"><span>{previewingSlide.deck}</span><span>16:9 · 1600 × 900</span><span>画布 {Math.round(editorScale * 100)}%</span><span>拖动绿色边框移动组件</span></div>
              </div>
              {editorInspectorOpen ? (
                <aside className={`slide-editor-inspector is-${editorInspectorSide}`}>
                <div className="editor-inspector-heading">
                  <span><strong>组件属性</strong><small>{editorComponents.length} 个可编辑文本组件</small></span>
                  <div className="editor-inspector-controls" role="group" aria-label="调整属性面板位置">
                    <button className={editorInspectorSide === "left" ? "is-active" : ""} type="button" onClick={() => setEditorInspectorSide("left")} aria-label="属性面板移到左侧"><ArrowLeft size={13} /></button>
                    <button className={editorInspectorSide === "right" ? "is-active" : ""} type="button" onClick={() => setEditorInspectorSide("right")} aria-label="属性面板移到右侧"><ArrowRight size={13} /></button>
                    <button type="button" onClick={() => setEditorInspectorOpen(false)} aria-label="收起属性面板"><X size={13} /></button>
                  </div>
                </div>
                {selectedEditorComponent ? (
                  <div className="editor-fields">
                    <label><span>文字</span><textarea rows={5} value={selectedEditorComponent.text} onChange={(event) => updateEditorComponent(selectedEditorComponent.id, { text: event.target.value })} /></label>
                    <label><span>字体大小</span><div><input type="range" min="6" max="120" step="1" value={selectedEditorComponent.fontSize ?? 16} onChange={(event) => updateEditorComponent(selectedEditorComponent.id, { fontSize: Number(event.target.value) })} /><input type="number" min="6" max="240" value={Math.round(selectedEditorComponent.fontSize ?? 16)} onChange={(event) => updateEditorComponent(selectedEditorComponent.id, { fontSize: Number(event.target.value) })} /></div></label>
                    <div className="editor-position-grid">
                      {([['x', 'X'], ['y', 'Y'], ['width', '宽'], ['height', '高']] as const).map(([key, label]) => <label key={key}><span>{label} %</span><input type="number" step="0.1" value={Number(selectedEditorComponent[key] ?? 0).toFixed(1)} onChange={(event) => updateEditorComponent(selectedEditorComponent.id, { [key]: Number(event.target.value) })} /></label>)}
                    </div>
                  </div>
                ) : <div className="editor-no-selection">在画布中选择一个文字组件</div>}
                <div className="editor-agent-card">
                  <div><Sparkles size={14} /><span><strong>Agent 改这一张</strong><small>只把当前 Slide 作为上下文</small></span></div>
                  <textarea rows={3} value={editorAgentInput} onChange={(event) => setEditorAgentInput(event.target.value)} placeholder="例如：把标题改得更有冲击力，并精简正文" />
                  <button className="primary-action" type="button" disabled={!editorAgentInput.trim() || agentBusy} onClick={() => void runEditorAgent()}>{agentBusy ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}{agentBusy ? "Agent 正在修改" : "应用到这张 Slide"}</button>
                </div>
                </aside>
              ) : <button className={`editor-panel-reopen is-${editorInspectorSide}`} type="button" onClick={() => setEditorInspectorOpen(true)}><Settings size={14} /> 打开属性面板</button>}
            </div>
          </section>
        </div>
      )}

      {uploadOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setUploadOpen(false); }}>
          <section className="upload-modal" role="dialog" aria-modal="true" aria-labelledby="upload-title">
            <div className="modal-head"><h2 id="upload-title">导入 PPTX 或 HTML</h2><button className="icon-button" type="button" onClick={() => setUploadOpen(false)} aria-label="关闭"><X size={18} /></button></div>
            <p>PPTX 会由 Agent 在本机解析文本、形状、图片、表格与图表，并重建为真正的 HTML5 / SVG；不会把整页截图当作 Slide。HTML 会按 slide 标记或 section 拆页。</p>
            <label className="upload-deck-name">
              <span>Deck 名称</span>
              <input maxLength={96} value={uploadDeckName} onChange={(event) => { setUploadDeckName(event.target.value); setUploadStatus(null); }} placeholder="请输入 Deck 名称" />
              <small>素材库、搜索和组装台会使用这个名称，不采用文件名。</small>
            </label>
            <input ref={fileInputRef} className="sr-only" type="file" accept=".pptx,.html,.htm,text/html,application/vnd.openxmlformats-officedocument.presentationml.presentation" onChange={(event) => { setUploadFile(event.target.files?.[0] ?? null); setUploadStatus(null); }} />
            <button className={`drop-zone ${uploadFile ? "has-file" : ""}`} type="button" onClick={() => fileInputRef.current?.click()}>
              <span className="drop-zone-icon">{uploadFile ? <FileUp size={24} /> : <Upload size={24} />}</span>
              <strong>{uploadFile ? uploadFile.name : "选择 PPTX 或单文件 HTML"}</strong>
              <span>{uploadFile ? formatBytes(uploadFile.size) : "支持 .pptx / .html / .htm，单个文件不超过 100 MB"}</span>
            </button>
            <div className="upload-tag-section">
              <div><strong>导入标签</strong><span>将应用到这个 Deck 的全部 Slides，之后可逐页修改</span></div>
              <div className="tag-form upload-tag-form">
                <label><span>行业</span><input value={uploadTagInputs.industry} onChange={(event) => setUploadTagInputs((current) => ({ ...current, industry: event.target.value }))} placeholder="例如：软件、制造、金融" /></label>
                <label><span>场景</span><input value={uploadTagInputs.scenario} onChange={(event) => setUploadTagInputs((current) => ({ ...current, scenario: event.target.value }))} placeholder="例如：产品介绍、方案汇报" /></label>
                <label><span>听众</span><input value={uploadTagInputs.audience} onChange={(event) => setUploadTagInputs((current) => ({ ...current, audience: event.target.value }))} placeholder="例如：CTO、客户、管理层" /></label>
              </div>
            </div>
            {uploadStatus && <div className="upload-status"><Circle size={8} fill="currentColor" />{uploadStatus}</div>}
            <div className="modal-actions">
              <button className="secondary-action" type="button" onClick={() => setUploadOpen(false)}>关闭</button>
              <button className="primary-action" type="button" disabled={!uploadFile || !uploadDeckName.trim() || uploadBusy} onClick={() => void uploadDeck()}>
                {uploadBusy ? <LoaderCircle size={16} className="spin" /> : <HardDrive size={16} />}{uploadBusy ? "正在复制…" : "导入到本机"}
              </button>
            </div>
          </section>
        </div>
      )}

      {taggingSlide && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setTaggingSlide(null); }}>
          <section className="upload-modal tag-modal" role="dialog" aria-modal="true" aria-labelledby="tag-title">
            <div className="modal-head"><div><span className="eyebrow">Slide metadata</span><h2 id="tag-title">给 Slide 打标签</h2></div><button className="icon-button" type="button" onClick={() => setTaggingSlide(null)} aria-label="关闭"><X size={18} /></button></div>
            <p><strong>{taggingSlide.title}</strong><br />多个标签可以用逗号或顿号分隔，之后都能在素材库与 overview 中搜索。</p>
            <div className="tag-form">
              <label><span>行业</span><input value={tagInputs.industry} onChange={(event) => setTagInputs((current) => ({ ...current, industry: event.target.value }))} placeholder="例如：软件、制造、金融" /></label>
              <label><span>场景</span><input value={tagInputs.scenario} onChange={(event) => setTagInputs((current) => ({ ...current, scenario: event.target.value }))} placeholder="例如：产品介绍、方案汇报" /></label>
              <label><span>听众</span><input value={tagInputs.audience} onChange={(event) => setTagInputs((current) => ({ ...current, audience: event.target.value }))} placeholder="例如：CTO、客户、管理层" /></label>
            </div>
            <div className="modal-actions">
              <button className="secondary-action" type="button" onClick={() => setTaggingSlide(null)}>取消</button>
              <button className="primary-action" type="button" disabled={tagSaving} onClick={() => void saveTags()}>{tagSaving ? <LoaderCircle size={16} className="spin" /> : <Tags size={16} />}{tagSaving ? "保存中…" : "保存标签"}</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
