"use client";

import { useState, useEffect, useRef } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import {
  FaUpload, FaSpinner, FaMagic, FaDownload, FaImages,
  FaCut, FaCoins, FaCheck, FaExclamationTriangle, FaTimes, FaChevronDown
} from "react-icons/fa";
import clsx from "clsx";
import { prepareImageForUpload, detectImageSize, fileToDataUrl } from "../lib/image-prepare";
import { GENDERS } from "@/lib/hairstyle-options";
import { optionById } from "@/lib/character-options";
import { validateSelection, buildCharacterPrompt, framingForSelection } from "@/lib/character-prompt";
import { FALLBACK_ASPECT_RATIOS, FALLBACK_PROMPT_MAX_LENGTH } from "@/lib/ai/capabilities";
import {
  emptyWorkspaceSnapshot,
  loadWorkspaceSnapshot,
  saveWorkspaceSnapshot,
  workspaceStorageKey,
} from "@/lib/workspace-storage";
import OptionPicker from "@/components/OptionPicker";
import config from "@/lib/config";

/**
 * How many times the browser asks for a picture that has not arrived.
 *
 * The provider is slow — its own fixed cost is about thirty-seven seconds and
 * a whole generation runs from forty-five to sixty-seven — and the platform
 * gives one request sixty seconds. So the request that makes the picture can
 * run out of time, and the browser asks again. Three goes is a little over
 * three minutes, which is longer than anyone waits for a picture.
 */
const MAX_GENERATION_ATTEMPTS = 3;

/**
 * What the Studio opens on when nothing else says otherwise: a short black
 * haircut, the way it always has. Everything else starts at "keep as it is"
 * — the photo's own clothes, pose, expression and background survive until
 * the user picks otherwise.
 */
const DEFAULT_SELECTION = { hair: { style: "short", color: "black" } };

/**
 * The ratios the picker offers before the server has answered.
 *
 * The live list comes from the provider's own capabilities — which provider
 * is active is the server's business, and the browser cannot read it. This
 * is the fallback for the moment before that answer arrives, and for the
 * case where it never does.
 */
const FALLBACK_RATIOS = FALLBACK_ASPECT_RATIOS;

/**
 * The shape of a picture, as the picker would name it.
 *
 * A rendered picture is 832 by 1248 pixels; what the user cares about is
 * "2:3". A shape the provider does not name is reduced to its own numbers,
 * so the label is always the truth about the picture on screen.
 */
function ratioLabel(size, known) {
  if (!size?.width || !size?.height) return "";

  const exact = (known || []).find((ratio) => {
    const [w, h] = String(ratio).split(":").map(Number);
    if (!w || !h) return false;
    return Math.abs(size.width / size.height - w / h) < 0.02;
  });
  if (exact) return exact;

  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const g = gcd(size.width, size.height) || 1;
  return `${Math.round(size.width / g)}:${Math.round(size.height / g)}`;
}

/**
 * The little rectangle that shows a ratio's shape in the picker.
 *
 * The widest side is 24 pixels, so every shape fits the same slot and the
 * picker reads as a row of pictures rather than a row of numbers.
 */
function ratioBox(ratio) {
  const parts = String(ratio).split(":").map(Number);
  const [w, h] = parts;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { w: 24, h: 24 };
  }
  const scale = 24 / Math.max(w, h);
  return {
    w: Math.max(4, Math.round(w * scale)),
    h: Math.max(4, Math.round(h * scale)),
  };
}

/**
 * A stored selection, or a stored style-and-colour pair from before the
 * selection existed, read into the picker's shape.
 *
 * Every id is checked against the catalogue rather than trusted: a
 * preference saved by an older version of the app, or a creation row made
 * before a category existed, must not produce a chip the picker does not
 * have.
 */
function readSelection(raw) {
  if (!raw) return null;
  const checked = validateSelection(raw);
  return checked.ok && Object.keys(checked.selection).length > 0
    ? checked.selection
    : null;
}

function readLegacyHair(styleId, colorId) {
  const hair = {};
  const style = styleId && optionById("hair", "style", styleId);
  const color = colorId && optionById("hair", "color", colorId);
  if (style && style.prompt !== null) hair.style = style.id;
  if (color && color.prompt !== null) hair.color = color.id;
  return Object.keys(hair).length > 0 ? { hair } : null;
}

export default function StudioPage() {
  const { data: session, update: updateSession } = useSession();
  const router = useRouter();

  // Inputs
  const [inputImage, setInputImage] = useState("");
  const [gender, setGender] = useState("unisex");
  // What the user picked in this visit. Null means "no pick yet", which lets
  // the saved preference — and then the built-in default — show through.
  const [pickedSelection, setPickedSelection] = useState(null);
  const [customPrompt, setCustomPrompt] = useState("");
  // The ratio the finished picture should have. Empty means "follow the
  // photo", which is what the app has always done.
  const [aspectRatio, setAspectRatio] = useState("");
  // The ratios the active provider accepts, asked of the server.
  const [providerRatios, setProviderRatios] = useState(FALLBACK_RATIOS);
  const [providerPromptMaxLength, setProviderPromptMaxLength] = useState(
    FALLBACK_PROMPT_MAX_LENGTH
  );
  // The size of the photo that was uploaded, and of the picture that came
  // back — so each preview can be shown at its own shape rather than in a
  // box that crops it.
  const [sourceSize, setSourceSize] = useState(null);
  const [resultSize, setResultSize] = useState(null);
  // The finished picture is fetched from its own endpoint rather than being
  // carried inside the response that announces it, so the page shows the
  // result without waiting for a megabyte of base64 to travel with it.
  const [resultImageUrl, setResultImageUrl] = useState("");
  const [creationId, setCreationId] = useState("");

  // Dropdown States
  const [isGenderOpen, setIsGenderOpen] = useState(false);

  const genderRef = useRef(null);

  // Status
  const [isUploading, setIsUploading] = useState(false);
  const [generatingStatus, setGeneratingStatus] = useState(""); // "", "generating", "success", "error"
  const [generatingError, setGeneratingError] = useState("");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const timerIntervalRef = useRef(null);

  // Which account's stored workspace has been restored into these states.
  // Null means "not yet". Keeping the owner, rather than a boolean, stops a
  // render for a new account writing the previous account's photo into the
  // new account's storage before the restore effect has run.
  const [restoredWorkspaceOwner, setRestoredWorkspaceOwner] = useState(null);
  const workspaceUserId = session?.user?.id || "guest";

  // Restore the working state when the Studio is opened again in this tab.
  // Reading in an effect, rather than in useState's initial value, keeps the
  // server-rendered page and the client's first render identical.
  useEffect(() => {
    let cancelled = false;

    // Restore in a callback rather than synchronously in the effect body:
    // the effect is subscribing to this account's external stored state, and
    // the owner gate below keeps the initial blank render from overwriting it.
    queueMicrotask(() => {
      if (cancelled) return;

      const restored =
        loadWorkspaceSnapshot(
          window.sessionStorage,
          workspaceStorageKey(workspaceUserId),
          FALLBACK_RATIOS
        ) || emptyWorkspaceSnapshot();

      setInputImage(restored.inputImage);
      setSourceSize(restored.sourceSize);
      setPickedSelection(restored.selection);
      setCustomPrompt(restored.customPrompt);
      setGender(restored.gender);
      setAspectRatio(restored.aspectRatio);
      setResultImageUrl(restored.resultImageUrl);
      setResultSize(restored.resultSize);
      setCreationId(restored.creationId);
      setGeneratingStatus(restored.resultImageUrl ? "success" : "");
      setGeneratingError("");
      setElapsedSeconds(0);
      setIsUploading(false);
      setRestoredWorkspaceOwner(workspaceUserId);
    });

    return () => {
      cancelled = true;
    };
  }, [workspaceUserId]);

  // Save after every working-state change. The owner check is what prevents
  // the initial blank render replacing the snapshot before it was restored.
  useEffect(() => {
    if (restoredWorkspaceOwner !== workspaceUserId) return;

    saveWorkspaceSnapshot(
      window.sessionStorage,
      workspaceStorageKey(workspaceUserId),
      {
        inputImage,
        sourceSize,
        selection: pickedSelection,
        customPrompt,
        gender,
        aspectRatio,
        resultImageUrl,
        resultSize,
        creationId,
      },
      providerRatios
    );
  }, [
    restoredWorkspaceOwner,
    workspaceUserId,
    inputImage,
    sourceSize,
    pickedSelection,
    customPrompt,
    gender,
    aspectRatio,
    resultImageUrl,
    resultSize,
    creationId,
    providerRatios,
  ]);

  // Load saved hairstyle if URL has ?id=
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const savedId = params.get("id");

    if (savedId) {
      const loadSavedCreation = async () => {
        try {
          const res = await fetch(`/api/creations?id=${savedId}`);
          if (res.ok) {
            const data = await res.json();
            setInputImage(data.inputImage);
            setResultImageUrl(data.imageUrl);
            setCreationId(data.id);
            setGender(data.gender);
            // A loaded creation is an explicit choice, so the saved
            // preference must not overwrite it. It lands in the same state
            // as a manual pick, which is what makes it win.
            setPickedSelection(
              readSelection(data.options) ??
                readLegacyHair(data.styleName, data.colorName)
            );
            const size = await detectImageSize(data.inputImage);
            setSourceSize(size);
          }
        } catch (e) {
          console.error("Error loading saved creation:", e);
        }
      };
      loadSavedCreation();
    }
  }, []);

  // The provider's own list of ratios.
  //
  // Which provider is active is the server's business — the browser cannot
  // read its environment — so it asks. The static list stands if the answer
  // never comes: the server checks the ratio it is given against the
  // provider's own list either way, so a stale answer here can only change
  // which shapes are offered, never which shape is used.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const res = await fetch("/api/ai/capabilities");
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        if (Array.isArray(data.aspectRatios) && data.aspectRatios.length > 0) {
          setProviderRatios(data.aspectRatios);
        }
        if (Number.isFinite(data.promptMaxLength) && data.promptMaxLength > 0) {
          setProviderPromptMaxLength(data.promptMaxLength);
        }
      } catch {
        // The fallback list stays.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // The finished picture's own shape, so the preview shows it at that shape
  // rather than letterboxing it into a fixed box.
  //
  // The size is cleared where the picture is cleared, not here: an effect
  // that resets state on the way in makes React render twice for nothing.
  useEffect(() => {
    if (!resultImageUrl) return;

    let cancelled = false;

    (async () => {
      const size = await detectImageSize(resultImageUrl);
      if (!cancelled) setResultSize(size);
    })();

    return () => {
      cancelled = true;
    };
  }, [resultImageUrl]);

  // The selection the studio runs on.
  //
  // Three sources, in order of how deliberate they are: what the user picked
  // in this visit (a manual pick, or a creation loaded from `?id=`), then the
  // selection saved on their account — or, from before selections existed,
  // the style and colour saved on their account — then the built-in default.
  //
  // Deriving it rather than copying it into state on an effect matters:
  // the session arrives asynchronously, so an effect would show the default
  // first and then change it under the visitor, and a `useState` initial
  // value would be captured before the preference is known and never applied
  // at all.
  const savedSelection =
    readSelection(session?.user?.preferredOptions) ??
    readLegacyHair(session?.user?.preferredStyle, session?.user?.preferredColor);

  const selection = pickedSelection ?? savedSelection ?? DEFAULT_SELECTION;

  // The same additional detail, in the same order, is used by the live
  // preview and by the request below. The user therefore sees the instruction
  // that will actually be sent, including the face-detail enhancement.
  const additionalDetail = customPrompt.trim();

  let livePrompt = "";
  let livePromptError = "";
  try {
    livePrompt = buildCharacterPrompt({
      selection,
      genderWord: gender === "unisex" ? "" : gender,
      customPrompt: additionalDetail,
      maxPromptLength: providerPromptMaxLength,
    }).prompt;
  } catch (err) {
    livePromptError = err.message || "The current options cannot be turned into a prompt.";
  }

  // The frame the chosen options ask for — a full-body pose needs a taller
  // picture than a headshot. The ratio picker shows this next to the
  // choices, so the user is told when the shape they picked does not suit
  // the pose they picked.
  const framing = framingForSelection(selection);

  // The shape of the finished picture, as the picker would name it — so the
  // preview says "2:3" rather than "832 by 1248".
  const resultRatioLabel = ratioLabel(resultSize, providerRatios);

  // The shape of the photo that was uploaded, for the same reason: it is
  // what "Auto" in the ratio picker will follow.
  const sourceRatioLabel = ratioLabel(sourceSize, providerRatios);

  // Timer hook
  useEffect(() => {
    if (generatingStatus === "generating") {
      timerIntervalRef.current = setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    } else {
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    }
    return () => {
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    };
  }, [generatingStatus]);

  // Click outside listener to close dropdowns
  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (genderRef.current && !genderRef.current.contains(e.target)) setIsGenderOpen(false);
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const handleUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Uploading spends the server's image-generation quota, so the endpoint
    // requires a signed-in user. Send them to the login page, which offers
    // Google and email sign-in — jumping straight to Google would hide the
    // other one.
    if (!session?.user) {
      router.push("/login");
      return;
    }

    setIsUploading(true);

    try {
      // The AI provider only takes JPEG and PNG, and a phone photo is far
      // bigger than we want to push through the API. The browser shrinks it
      // and converts it before anything leaves the page.
      const prepared = await prepareImageForUpload(file);

      // The picture becomes a data: URL here, in the browser. It used to be
      // uploaded to the server, which encoded it there and sent the string
      // back — several megabytes of upload and a round trip for something
      // the browser already had in its hand.
      const url = await fileToDataUrl(prepared);
      setInputImage(url);
      setResultImageUrl("");
      setResultSize(null);
      // The photo's own shape, so the preview can show all of it.
      const size = await detectImageSize(url);
      setSourceSize(size);
    } catch (err) {
      console.error(err);
      alert(err.message || "Failed to upload image. Please try again.");
    } finally {
      setIsUploading(false);
      // Let the same photo be picked again after a mistake.
      if (e.target) e.target.value = "";
    }
  };

  const handleGenerate = async () => {
    if (!session?.user) {
      router.push("/login");
      return;
    }

    if (!inputImage) {
      setGeneratingError("Please upload a photo of your face first.");
      setGeneratingStatus("error");
      return;
    }

    setGeneratingStatus("generating");
    setGeneratingError("");
    setResultImageUrl("");
    setResultSize(null);
    // The clock starts here rather than in the effect that runs the timer:
    // resetting it there would be a second update to the same value a
    // render later, for no reason.
    setElapsedSeconds(0);

    try {
      // The provider re-frames the picture to the ratio it is asked for, so
      // the result keeps the shape of the photo the user picked rather than
      // being cropped into a square. Which ratios exist belongs to the
      // provider, so the browser sends the picture's own size and the server
      // picks the ratio.
      const size = await detectImageSize(inputImage);

      const res = await fetch("/api/generation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inputImage,
          sourceWidth: size?.width ?? null,
          sourceHeight: size?.height ?? null,
          gender,
          // The ids, not the words: the server renders the prompt from its
          // own copy of the catalogue.
          options: selection,
          // The shape the user asked for. Empty means "the shape of the
          // photo", which the server works out for itself.
          aspectRatio: aspectRatio || null,
          customPrompt: additionalDetail
        })
      });

      if (res.status === 402) {
        const body = await res.json().catch(() => null);
        setGeneratingError(
          body?.error || "Insufficient credits. Please purchase a credit pack on the pricing page."
        );
        setGeneratingStatus("error");
        return;
      }

      if (!res.ok) {
        // The server explains what went wrong — a rejected key, a rate
        // limit, a provider that is down. Throwing all of that away and
        // showing "try again" would leave the user with nothing to act on.
        const body = await res.json().catch(() => null);
        setGeneratingError(
          body?.error ||
            (res.status === 504
              ? "The AI took too long to answer and the request timed out. Please try again."
              : "Generation request failed. Please try again.")
        );
        setGeneratingStatus("error");
        // A failed generation is refunded, so the balance in the navbar has
        // moved even though the request did not succeed.
        updateSession();
        return;
      }

      const data = await res.json();

      updateSession(); // refresh credits

      if (data.status === "completed" && data.imageUrl) {
        setResultImageUrl(data.imageUrl);
        setCreationId(data.id);
        setGeneratingStatus("success");
      } else if (data.status === "failed") {
        // The provider explains what went wrong — show that instead of a
        // generic "try again".
        setGeneratingError(
          data.error ||
            "The transformation failed. Please review your photo and try again."
        );
        setGeneratingStatus("error");
      } else {
        // The generation was accepted. The picture is made in a request of
        // its own — the provider is slow, and the platform gives a request
        // sixty seconds — so the browser asks for it until it arrives.
        runGeneration(data.id, data.aspectRatio);
      }
    } catch (err) {
      console.error(err);
      setGeneratingError("An error occurred during generation. Please try again.");
      setGeneratingStatus("error");
    }
  };

  /**
   * Ask for the picture until it arrives.
   *
   * The picture is made by the provider, and the provider's own fixed cost
   * was measured at about thirty-seven seconds — a whole generation at
   * forty-five to sixty-seven. That does not fit in one request on the plan
   * this app runs on, so the request that makes the picture is given the
   * whole of a request, and when the provider is too slow even for that the
   * browser asks again.
   *
   * The credits are taken once, when the generation is created, and given
   * back if every attempt fails.
   */
  const runGeneration = async (id, ratio) => {
    for (let attempt = 1; attempt <= MAX_GENERATION_ATTEMPTS; attempt += 1) {
      try {
        const res = await fetch("/api/generation/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, aspectRatio: ratio || null })
        });

        const data = await res.json().catch(() => null);

        if (data?.status === "completed" && data.imageUrl) {
          setResultImageUrl(data.imageUrl);
          setCreationId(data.id);
          setGeneratingStatus("success");
          updateSession();
          return;
        }

        if (data?.status === "failed") {
          setGeneratingError(
            data.error ||
              "The transformation failed. Please review your photo and try again."
          );
          setGeneratingStatus("error");
          // The credits went back with the failure.
          updateSession();
          return;
        }

        // Still working: the provider did not answer in time and the server
        // is waiting for another go.
        if (attempt < MAX_GENERATION_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      } catch (err) {
        console.error(err);
      }
    }

    // Every attempt ran out of time. The row is retired and the credits
    // come back.
    try {
      await fetch("/api/generation/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, abandon: true })
      });
    } catch (err) {
      console.error(err);
    }

    setGeneratingError(
      "The image provider did not answer in time. Your credits have been returned."
    );
    setGeneratingStatus("error");
    updateSession();
  };

  const handleDownload = async () => {
    if (!resultImageUrl) return;
    try {
      const response = await fetch(resultImageUrl);
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `character_${creationId || Date.now()}.jpg`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (e) {
      window.open(resultImageUrl, "_blank");
    }
  };

  return (
    <div className="flex-1 flex flex-col md:flex-row md:overflow-hidden overflow-y-auto bg-zinc-950 text-zinc-100 font-sans">

      {/* ─── LEFT PANEL: OPTIONS ────────────────────────────────────────── */}
      <div className="w-full md:w-[420px] border-r border-zinc-800 bg-zinc-900/60 flex flex-col md:overflow-y-auto overflow-visible flex-shrink-0">

        {/* Header */}
        <div className="p-5 border-b border-zinc-800 flex-shrink-0 bg-zinc-900/80">
          <h1 className="text-lg font-heading font-extrabold text-white tracking-tight flex items-center gap-2">
            <FaCut className="text-violet-400 rotate-90" /> AI Character Studio
          </h1>
          <p className="text-xs text-zinc-300 mt-1.5 font-medium">Upload your portrait photo and change the hair, clothes, pose and background.</p>
        </div>

        {/* Form controls */}
        <div className="p-5 space-y-6 flex-1 bg-zinc-900/30">

          {/* 1. Portrait Upload */}
          <div>
            <label className="block text-[10px] font-black text-zinc-300 uppercase tracking-wider mb-2">
              1. Upload Face Photo
            </label>
            <div className="relative group border border-dashed border-zinc-700 hover:border-violet-500 rounded-lg overflow-hidden bg-zinc-950 transition-all duration-200">
              {inputImage ? (
                <div className="flex flex-col">
                  <div className="relative flex justify-center">
                    {/* The photo is shown whole, at its own shape: the box
                        grows with the picture instead of cropping it. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={inputImage}
                      alt="Input Portrait"
                      className="block w-auto h-auto max-w-full max-h-[340px] object-contain"
                    />
                    <button
                      onClick={() => {
                        setInputImage("");
                        setResultImageUrl("");
                        setSourceSize(null);
                        setResultSize(null);
                      }}
                      className="absolute top-2 right-2 p-1.5 rounded-full bg-zinc-900/90 hover:bg-zinc-800 hover:text-red-400 border border-zinc-800 cursor-pointer transition-colors"
                      title="Remove image"
                    >
                      <FaTimes className="text-[10px]" />
                    </button>
                  </div>
                  {/* The photo's own shape, so "Auto" in the ratio picker
                      says something the user can read. */}
                  {sourceRatioLabel && (
                    <span className="self-center mt-2 mb-2 text-[9px] font-black text-zinc-400 uppercase tracking-wider">
                      Your photo · {sourceRatioLabel}
                    </span>
                  )}
                </div>
              ) : (
                <label className="flex flex-col items-center justify-center p-4 text-center cursor-pointer aspect-[4/3]">
                  {isUploading ? (
                    <FaSpinner className="animate-spin text-xl text-violet-400 mb-2" />
                  ) : (
                    <FaUpload className="text-zinc-500 mb-2 group-hover:text-violet-400 transition-colors" />
                  )}
                  <span className="text-xs font-bold text-zinc-200 group-hover:text-white">
                    {isUploading ? "Uploading..." : "Click or drop your photo"}
                  </span>
                  <span className="text-[9px] text-zinc-500 font-bold mt-1">Clear front-facing selfie works best</span>
                  <input type="file" accept="image/*" onChange={handleUpload} className="hidden" />
                </label>
              )}
            </div>
          </div>

          {/* 2. Custom Select Dropdown: Gender */}
          <div ref={genderRef} className="relative">
            <label className="block text-[10px] font-black text-zinc-300 uppercase tracking-wider mb-2">
              2. Target Gender / Face Shape Profile
            </label>
            <button
              type="button"
              onClick={() => {
                setIsGenderOpen(!isGenderOpen);
              }}
              className="w-full bg-zinc-950 border border-zinc-800 hover:border-zinc-700 rounded-lg px-4 py-3.5 text-left text-xs font-extrabold text-white flex justify-between items-center cursor-pointer transition-all focus:outline-none focus:ring-1 focus:ring-violet-500/50"
            >
              <span>{GENDERS.find(g => g.id === gender)?.name}</span>
              <FaChevronDown className={clsx("text-zinc-500 text-[10px] transition-transform duration-200", isGenderOpen && "transform rotate-180")} />
            </button>

            {isGenderOpen && (
              <div className="absolute z-30 top-full mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-lg shadow-xl py-1.5 overscroll-contain">
                {GENDERS.map((g) => {
                  const isSelected = gender === g.id;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        setGender(g.id);
                        setIsGenderOpen(false);
                      }}
                      className={clsx(
                        "w-full text-left px-4 py-2.5 text-xs transition-colors flex justify-between items-center cursor-pointer",
                        isSelected
                          ? "bg-violet-600/20 text-white font-extrabold border-l-2 border-violet-500"
                          : "text-zinc-300 hover:bg-zinc-800 hover:text-white"
                      )}
                    >
                      <span>{g.name}</span>
                      {isSelected && <FaCheck className="text-violet-400 text-xs" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 3. The character options */}
          <div>
            <label className="block text-[10px] font-black text-zinc-300 uppercase tracking-wider mb-2">
              3. Choose What Changes
            </label>
            <p className="text-[9px] text-zinc-500 font-bold mb-3">
              Anything left at &quot;keep as it is&quot; stays the way the photo has it.
            </p>
            <OptionPicker
              value={selection}
              onChange={setPickedSelection}
              variant="studio"
            />
          </div>

          {/* 4. Image Ratio */}
          <div>
            <label className="block text-[10px] font-black text-zinc-300 uppercase tracking-wider mb-2">
              4. Image Ratio
            </label>
            <p className="text-[9px] text-zinc-500 font-bold mb-3">
              The shape of the finished picture. &quot;Auto&quot; keeps the shape of your photo.
            </p>
            <div className="grid grid-cols-3 gap-2 max-h-[260px] overflow-y-auto pr-1">
              <button
                type="button"
                onClick={() => setAspectRatio("")}
                aria-pressed={aspectRatio === ""}
                className={clsx(
                  "flex flex-col items-center justify-center gap-1 py-2 rounded-lg border transition-all cursor-pointer",
                  aspectRatio === ""
                    ? "bg-violet-600/20 border-violet-500 text-white"
                    : "bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-600 hover:text-white"
                )}
              >
                <FaImages className="text-xs" />
                <span className="text-[10px] font-black">Auto</span>
                <span className="text-[8px] opacity-60 font-bold">match photo</span>
              </button>

              {providerRatios.map((ratio) => {
                const box = ratioBox(ratio);
                const isSelected = aspectRatio === ratio;
                return (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setAspectRatio(ratio)}
                    aria-pressed={isSelected}
                    title={`${ratio} picture`}
                    className={clsx(
                      "flex flex-col items-center justify-center gap-1 py-2 rounded-lg border transition-all cursor-pointer",
                      isSelected
                        ? "bg-violet-600/20 border-violet-500 text-white"
                        : "bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-600 hover:text-white"
                    )}
                  >
                    <span className="flex h-7 items-center justify-center w-full">
                      <span
                        className={clsx("block border-2 rounded-sm", isSelected ? "border-violet-400" : "border-zinc-500")}
                        style={{ width: `${box.w}px`, height: `${box.h}px` }}
                      />
                    </span>
                    <span className="text-[10px] font-black">{ratio}</span>
                  </button>
                );
              })}
            </div>

            {aspectRatio && framing === "full-body" && aspectRatio !== "2:3" && (
              <p className="text-[9px] font-bold text-amber-300 mt-2">
                A full-body pose fits better in 2:3 — you picked {aspectRatio}.
              </p>
            )}
          </div>

          {/* 5. The exact prompt, live */}
          <div>
            <div className="flex items-center justify-between gap-3 mb-2">
              <label className="block text-[10px] font-black text-zinc-300 uppercase tracking-wider">
                5. Live Generation Prompt
              </label>
              <span className="text-[9px] font-bold text-zinc-500 tabular-nums">
                {livePrompt.length} / {providerPromptMaxLength}
              </span>
            </div>
            <p className="text-[9px] text-zinc-500 font-bold mb-2">
              This is the exact instruction sent to the image provider. It updates as you change the options.
            </p>
            <pre className="w-full max-h-52 overflow-y-auto whitespace-pre-wrap select-text bg-zinc-950 border border-violet-900/50 rounded-lg px-3 py-2.5 text-[11px] leading-relaxed font-medium text-zinc-200">
              {livePrompt}
            </pre>
            {livePromptError && (
              <p className="mt-2 text-[10px] font-bold text-red-400">
                {livePromptError}
              </p>
            )}

            <label
              htmlFor="additional-styling"
              className="block text-[9px] font-black text-zinc-400 uppercase tracking-wider mt-3 mb-1.5"
            >
              Additional styling (optional)
            </label>
            <textarea
              id="additional-styling"
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              maxLength={500}
              rows={2}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2.5 text-xs font-medium text-white placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-violet-500/50 resize-none transition-all"
              placeholder="Extra detail on top of your picks, e.g. wet styled look, soft evening light..."
            />
          </div>

        </div>

        {/* Footer actions */}
        <div className="p-5 border-t border-zinc-800 bg-zinc-900 flex-shrink-0 space-y-3">
          <button
            onClick={handleGenerate}
            disabled={generatingStatus === "generating" || isUploading || Boolean(livePromptError)}
            className="w-full bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white rounded-lg py-3.5 text-xs font-black flex items-center justify-center gap-2 transition-all disabled:opacity-50 cursor-pointer shadow-lg shadow-violet-500/10 active:scale-[0.99]"
          >
            {generatingStatus === "generating" ? (
              <>
                <FaSpinner className="animate-spin text-xs text-white" />
                <span>Transforming... ({elapsedSeconds}s)</span>
              </>
            ) : (
              <>
                <FaMagic className="text-xs text-white animate-pulse" />
                <span>{session?.user ? "Generate Transformation" : "Sign in to generate"}</span>
              </>
            )}
          </button>
          <div className="flex items-center justify-between text-[9px] font-black text-zinc-400 px-1">
            <span>Cost: {config.ai.generationCost} Credits</span>
            <span className="flex items-center gap-1 text-amber-300 bg-amber-955/20 border border-amber-800/40 rounded px-2 py-0.5 font-bold">
              <FaCoins /> Deducts balance live
            </span>
          </div>

          {generatingStatus === "error" && (
            <p className="text-[10px] text-red-400 bg-red-950/30 border border-red-900/40 rounded px-3 py-2 flex items-start gap-2 shadow-inner">
              <FaExclamationTriangle className="text-red-500 flex-shrink-0 mt-0.5" />
              <span>{generatingError}</span>
            </p>
          )}
        </div>

      </div>

      {/* ─── RIGHT PANEL: OUTPUT PREVIEW ────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col md:overflow-hidden bg-zinc-950">

        {/* Output Header */}
        <div className="px-5 py-3.5 bg-zinc-900/40 border-b border-zinc-800 flex items-center justify-between gap-3 flex-shrink-0">
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-bold text-white tracking-tight leading-none">Transformation Preview</h2>
            <p className="text-[10px] text-zinc-400 mt-1 font-medium font-sans">View your newly transformed character</p>
          </div>
          {resultImageUrl && (
            <button
              onClick={handleDownload}
              className="flex items-center gap-1.5 text-xs font-bold text-white bg-zinc-900 border border-zinc-800 px-3.5 py-2 rounded-lg hover:bg-zinc-800 hover:border-zinc-700 transition-all cursor-pointer"
            >
              <FaDownload className="text-[10px]" /> Download HD
            </button>
          )}
        </div>

        {/* Main preview body */}
        <div className="flex-1 p-5 flex flex-col justify-center items-center overflow-y-auto max-w-4xl mx-auto w-full">
          {/* The box takes the shape of whatever it holds: the finished
              picture at its own ratio, the photo at the photo's ratio. A
              fixed box with the picture fitted inside it is what made the
              preview look cropped before. */}
          <div className="relative inline-flex max-w-full rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950 shadow-2xl items-center justify-center min-h-[300px] min-w-[240px]">

            {resultImageUrl ? (
              <div className="relative group inline-flex">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={resultImageUrl}
                  alt="AI Character Studio Result"
                  className="block w-auto h-auto max-w-full max-h-[75vh] object-contain"
                />

              </div>
            ) : generatingStatus === "generating" ? (
              <div className="flex flex-col items-center justify-center text-center p-8 bg-zinc-950 text-zinc-200">
                <div className="relative flex items-center justify-center mb-6">
                  <div className="h-16 w-16 rounded-full border-2 border-dashed border-violet-500 animate-spin" />
                  <FaCut className="absolute text-xl text-transparent bg-clip-text bg-gradient-to-r from-violet-400 to-fuchsia-400 animate-bounce rotate-90" />
                </div>
                <p className="text-sm font-heading font-black text-white">Transforming Character...</p>
                <p className="text-xs text-zinc-400 mt-2.5 max-w-xs leading-relaxed font-medium">
                  Applying your picks onto the photo while keeping the same identity. Estimated time: 10-15s...
                </p>
              </div>
            ) : (
              inputImage ? (
                <div className="flex flex-col items-center justify-center gap-4 p-6">
                  <div className="flex flex-col items-center gap-2">
                    <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Your Portrait Photo</div>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={inputImage}
                      alt="Face Upload Preview"
                      className="block w-auto h-auto max-w-full max-h-[60vh] object-contain rounded-xl border border-zinc-800 bg-zinc-900 shadow-md"
                    />
                  </div>
                  <p className="text-[11px] text-zinc-400 text-center font-bold">
                    Click &quot;Generate Transformation&quot; on the left to start.
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center text-center p-8 bg-zinc-950 text-zinc-400">
                  <FaCut className="text-zinc-600 text-3xl mb-3 rotate-90" />
                  <p className="text-sm font-bold text-white">No Face Photo Loaded</p>
                  <p className="text-xs text-zinc-400 mt-1.5 font-medium">Upload a front-facing portrait selfie in the left panel to begin</p>
                </div>
              )
            )}

            {/* Status badge overlay */}
            {resultImageUrl && (
              <div className="absolute top-4 left-4 bg-zinc-950/95 border border-zinc-850 text-violet-400 text-[9px] font-black px-2.5 py-1 rounded-lg z-20 shadow-md flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-ping" />
                <span>Transformed Look</span>
                {resultRatioLabel && (
                  <span className="text-zinc-300">· {resultRatioLabel}</span>
                )}
              </div>
            )}
          </div>
        </div>

      </div>

    </div>
  );
}
