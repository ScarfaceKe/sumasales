import { useState, useRef, useCallback, useMemo } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { describeError } from "@/lib/friendlyErrors";
import { motion, AnimatePresence } from "framer-motion";
import {
  Upload,
  Video,
  Trash2,
  Clock,
  Film,
  Smartphone,
  Monitor,
  AlertCircle,
  CheckCircle,
  X,
  Play,
  Share2,
  Scissors,
  Sparkles,
  Package,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ALLOWED_EXTENDED_VIDEO_MIME_TYPES,
  ALLOWED_VIDEO_MIME_TYPES,
  resolveUploadMimeType,
} from "@/convex/securityPolicy";

const fadeIn = {
  hidden: { opacity: 0, y: 10 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.3 } },
};

function LoadingSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-8 bg-white/20 rounded-xl w-1/3" />
      <div className="glass-card rounded-2xl p-6 h-48" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="glass-card rounded-2xl h-64" />
        ))}
      </div>
    </div>
  );
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getDeviceIcon(deviceInfo?: string) {
  if (!deviceInfo) return <Monitor className="h-4 w-4" />;
  if (/android|iphone|ipad/i.test(deviceInfo)) return <Smartphone className="h-4 w-4" />;
  return <Monitor className="h-4 w-4" />;
}

export default function VideoGalleryTab() {
  const uploadStats = useQuery(api.videoGallery.getUploadStats);
  const myVideos = useQuery(api.videoGallery.listMyVideos);
  const myProducts = useQuery(api.distributorProducts.listActive);
  const allProducts = useQuery(api.products.list);
  const generateUploadUrl = useMutation(api.videoGallery.generateUploadUrl);
  const saveVideo = useMutation(api.videoGallery.saveVideo);
  const deleteVideo = useMutation(api.videoGallery.deleteVideo);
  const postVideoToSocial = useMutation(api.videoGallery.postVideoToSocial);
  const postVideoViaZernio = useMutation(api.videoGallery.postVideoViaZernio);
  const connectedAccounts = useQuery(api.socialConnections.getConnectedAccounts);
  const zernioConnection = useQuery(api.zernioConnect.getMyZernioConnection);

  // Post Now target list = the UNION of both connection lanes: legacy OAuth
  // accounts AND Zernio accounts (main slot = IG+FB, extra slot = TikTok).
  // Zernio-only distributors (the normal case) previously saw an empty
  // picker even with all three platforms connected.
  const postTargets = useMemo(() => {
    const legacy = (connectedAccounts ?? [])
      .filter((a) => a.isActive)
      .map((a) => ({
        key: `legacy:${a._id}`,
        id: String(a._id),
        lane: "legacy" as const,
        platform: a.platform as string,
        label: a.pageTitle || a.accountName || a.platform,
      }));
    const zernio = [
      ...(zernioConnection?.main?.accounts ?? []),
      ...(zernioConnection?.extra?.accounts ?? []),
      ...(zernioConnection?.accounts ?? []), // legacy single-slot rows
    ]
      .filter((a) => a.isActive)
      .map((a) => ({
        key: `zernio:${a.id}`,
        id: String(a.id),
        lane: "zernio" as const,
        platform: a.platform as string,
        label: a.displayName ? `${a.displayName} (@${a.username})` : `@${a.username}`,
      }));
    // De-dupe by platform: a platform connected in both lanes offers the
    // legacy entry first (it posts natively).
    const seen = new Set<string>();
    return [...legacy, ...zernio].filter((t) => {
      if (seen.has(t.platform)) return false;
      seen.add(t.platform);
      return true;
    });
  }, [connectedAccounts, zernioConnection]);

  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [videoTitle, setVideoTitle] = useState("");
  const [showUploadForm, setShowUploadForm] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [videoDuration, setVideoDuration] = useState<number>(0);
  const [selectedProductId, setSelectedProductId] = useState<string>("");
  const [trimWarning, setTrimWarning] = useState<string | null>(null);
  // Post Now: which video's account picker is open + the chosen account.
  const [postingVideoId, setPostingVideoId] = useState<string | null>(null);
  const [postTargetId, setPostTargetId] = useState<string>("");
  const [isPosting, setIsPosting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const clearMessages = useCallback(() => {
    setError(null);
    setSuccess(null);
    setTrimWarning(null);
  }, []);

  const handleFileSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      clearMessages();
      const file = e.target.files?.[0];
      if (!file) return;

      // Validate file type. Phone pickers often report file.type as EMPTY
      // (or application/octet-stream) — resolve it from the filename first,
      // or every camera video gets rejected here before it even uploads.
      const effectiveType = resolveUploadMimeType(file.type, file.name);
      const allowedTypes: readonly string[] = [
        ...ALLOWED_VIDEO_MIME_TYPES,
        ...ALLOWED_EXTENDED_VIDEO_MIME_TYPES,
      ];
      if (!allowedTypes.includes(effectiveType)) {
        setError("Unsupported format. Please use MP4, MOV, WebM, AVI, MKV, or 3GP.");
        return;
      }

      // Validate file size (50MB max)
      if (file.size > 50 * 1024 * 1024) {
        setError("Video too large. Maximum size is 50MB.");
        return;
      }

      setSelectedFile(file);
      setVideoTitle(file.name.replace(/\.[^/.]+$/, "").slice(0, 100));

      // Create preview and check duration
      const url = URL.createObjectURL(file);
      setPreviewUrl(url);

      const video = document.createElement("video");
      video.preload = "metadata";
      video.onloadedmetadata = () => {
        const duration = Math.ceil(video.duration);
        setVideoDuration(duration);
        if (duration > 60) {
          // Don't reject — just warn about trimming
          setTrimWarning(
            `Your video is ${formatDuration(duration)} long. It will be automatically trimmed to the first 60 seconds when posted.`,
          );
        } else {
          setTrimWarning(null);
        }
      };
      video.src = url;
    },
    [clearMessages],
  );

  const handleUpload = useCallback(async () => {
    if (!selectedFile || !videoTitle.trim() || !selectedProductId) return;

    clearMessages();
    setIsUploading(true);
    setUploadProgress("Preparing upload...");

    try {
      // Resolve the MIME once: phone pickers leave file.type empty, and an
      // empty Content-Type header makes the storage endpoint reject the POST.
      const effectiveType = resolveUploadMimeType(selectedFile.type, selectedFile.name);

      // 1. Get upload URL (server re-validates type + size — never trusts the client)
      setUploadProgress("Generating upload URL...");
      const uploadUrl = await generateUploadUrl({
        fileType: effectiveType,
        fileSizeBytes: selectedFile.size,
        originalFileName: selectedFile.name,
      });

      // 2. Upload to Convex storage
      setUploadProgress("Uploading video...");
      const response = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": effectiveType },
        body: selectedFile,
      });

      if (!response.ok) throw new Error("Upload failed. Please try again.");

      const { storageId } = await response.json();

      // 3. Save video metadata with product selection
      setUploadProgress("Saving video...");
      const detectDevice = () => {
        const ua = navigator.userAgent;
        if (/android/i.test(ua)) return "Android";
        if (/iphone|ipad/i.test(ua)) return "iOS";
        return "Desktop";
      };

      const result = await saveVideo({
        videoStorageId: storageId,
        productId: selectedProductId as any,
        title: videoTitle.trim(),
        durationSeconds: videoDuration,
        fileSizeBytes: selectedFile.size,
        mimeType: effectiveType,
        deviceInfo: `${detectDevice()} ${navigator.userAgent.includes("Mobile") ? "Mobile" : "Desktop"}`,
      });

      // Show the AI scheduling message from the server
      setSuccess(result.message);

      // Reset form
      setSelectedFile(null);
      setPreviewUrl(null);
      setVideoTitle("");
      setVideoDuration(0);
      setSelectedProductId("");
      setTrimWarning(null);
      setShowUploadForm(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (err) {
      setError(describeError(err).message || "Upload failed. Please try again.");
    } finally {
      setIsUploading(false);
      setUploadProgress("");
    }
  }, [
    selectedFile,
    videoTitle,
    selectedProductId,
    videoDuration,
    generateUploadUrl,
    saveVideo,
    clearMessages,
  ]);

  const handleDelete = useCallback(
    async (videoId: string, title: string) => {
      if (!confirm(`Delete "${title}"? This video will be removed permanently and can never be posted again.`))
        return;
      clearMessages();
      try {
        await deleteVideo({ videoId: videoId as any });
        setSuccess("Video deleted permanently. It will not be posted again.");
      } catch (err) {
        setError(describeError(err).message || "We could not delete that video — please try again.");
      }
    },
    [deleteVideo, clearMessages],
  );

  // POST NOW: schedule this video onto one connected account NOW. The
  // backend records an owner-pinned scheduled post the 15-minute publisher
  // sweep picks up and sends through the real platform API.
  const handlePostNow = useCallback(
    async (videoId: string, title: string) => {
      clearMessages();
      if (!postTargetId) {
        setError("Choose the account to post this video to first.");
        return;
      }
      setIsPosting(true);
      try {
        // Target ids are lane-prefixed — dispatch to the matching backend.
        if (postTargetId.startsWith("zernio:")) {
          await postVideoViaZernio({
            videoId: videoId as any,
            zernioAccountId: postTargetId.replace("zernio:", "") as any,
            caption: title,
          });
        } else {
          await postVideoToSocial({
            videoId: videoId as any,
            socialAccountId: postTargetId as any,
            caption: title,
          });
        }
        setSuccess(`"${title}" is scheduled — it posts to your account within 15 minutes.`);
        setPostingVideoId(null);
        setPostTargetId("");
      } catch (err) {
        setError(describeError(err).message || "We could not schedule that post — please try again.");
      } finally {
        setIsPosting(false);
      }
    },
    [postVideoToSocial, postVideoViaZernio, postTargetId, clearMessages],
  );

  if (!uploadStats || !myVideos) return <LoadingSkeleton />;

  const hasNoProducts = !myProducts || myProducts.length === 0;

  return (
    <motion.div variants={fadeIn} initial="hidden" animate="visible" className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-foreground">My Video Gallery</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Upload short videos for your products — the AI posts them at the best times.
          </p>
        </div>
        <Button
          onClick={() => {
            setShowUploadForm(!showUploadForm);
            clearMessages();
          }}
          className="bg-emerald-600 hover:bg-emerald-700 text-white"
        >
          <Upload className="h-4 w-4 mr-2" />
          Upload Video
        </Button>
      </div>

      {/* No Products Warning */}
      {hasNoProducts && (
        <div className="glass-card rounded-2xl p-5 border border-amber-500/30">
          <div className="flex items-center gap-3">
            <Package className="h-5 w-5 text-amber-600 shrink-0" />
            <div>
              <p className="text-sm font-bold text-foreground">No products selected yet</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                You need to select at least 7 products to promote before you can upload videos.{" "}
                <a href="/select-products" className="text-emerald-600 underline">
                  Go to Product Selection
                </a>
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Upload Stats Bar */}
      <div className="glass-card rounded-2xl p-4 flex items-center gap-6 flex-wrap">
        <div className="flex items-center gap-2">
          <Film className="h-5 w-5 text-emerald-600" />
          <span className="text-sm font-medium">
            {uploadStats.todayCount} / {uploadStats.maxPerDay} videos today
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Clock className="h-5 w-5 text-amber-600" />
          <span className="text-sm font-medium">
            Max {uploadStats.maxDurationSeconds}s per video
          </span>
        </div>
        <div className="flex items-center gap-2 ml-auto">
          <span className="text-sm text-muted-foreground">
            {uploadStats.remaining} upload{uploadStats.remaining !== 1 ? "s" : ""} remaining today
          </span>
        </div>
      </div>

      {/* Messages */}
      <AnimatePresence>
        {error && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="flex items-center gap-3 bg-red-500/10 border border-red-500/20 rounded-xl p-4"
          >
            <AlertCircle className="h-5 w-5 text-red-500 shrink-0" />
            <p className="text-sm text-red-600">{error}</p>
            <button onClick={clearMessages} className="ml-auto text-red-500 hover:text-red-700">
              <X className="h-4 w-4" />
            </button>
          </motion.div>
        )}
        {success && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-4 space-y-2"
          >
            <div className="flex items-center gap-3">
              <CheckCircle className="h-5 w-5 text-emerald-500 shrink-0" />
              <p className="text-sm text-emerald-600 font-medium">{success}</p>
              <button onClick={clearMessages} className="ml-auto text-emerald-500 hover:text-emerald-700">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center gap-2 ml-8 text-xs text-emerald-700/70">
              <Sparkles className="h-3 w-3" />
              <span>
                The AI will rotate this video across your connected social accounts at optimal engagement times.
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Upload Form */}
      <AnimatePresence>
        {showUploadForm && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="glass-card rounded-2xl p-6 space-y-4">
              <h3 className="text-lg font-bold text-foreground">Upload New Video</h3>

              {/* Step 1: Product Selection */}
              <div>
                <label className="text-sm font-bold text-foreground flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white text-xs">
                    1
                  </span>
                  Choose a Product to Promote
                </label>
                <p className="text-xs text-muted-foreground mt-1 mb-2">
                  Select which product this video is about. You can upload up to 3 videos per day
                  (for the same or different products).
                </p>
                {hasNoProducts ? (
                  <p className="text-sm text-amber-600">
                    No products selected.{" "}
                    <a href="/select-products" className="underline">
                      Select products first
                    </a>
                    .
                  </p>
                ) : (
                  <select
                    value={selectedProductId}
                    onChange={(e) => setSelectedProductId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white/10 border border-white/20 text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                  >
                    <option value="">— Select a product —</option>
                    {myProducts?.map((dp) => {
                      const product = allProducts?.find((p) => p._id === dp.productId);
                      if (!product) return null;
                      return (
                        <option key={dp.productId} value={dp.productId}>
                          {product.name} ({product.category})
                        </option>
                      );
                    })}
                  </select>
                )}
              </div>

              {/* Step 2: File Selection */}
              <div>
                <label className="text-sm font-bold text-foreground flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white text-xs">
                    2
                  </span>
                  Select Video File
                </label>
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="border-2 border-dashed border-emerald-500/30 rounded-xl p-8 text-center cursor-pointer hover:border-emerald-500/50 transition-colors mt-2"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="video/mp4,video/quicktime,video/webm,video/x-msvideo,video/x-matroska,video/3gpp"
                    onChange={handleFileSelect}
                    className="hidden"
                  />
                  {previewUrl ? (
                    <div className="space-y-3">
                      <video
                        src={previewUrl}
                        className="max-h-48 mx-auto rounded-lg"
                        controls
                      />
                      <p className="text-sm text-muted-foreground">
                        {selectedFile?.name} — {formatFileSize(selectedFile?.size || 0)} —{" "}
                        {formatDuration(videoDuration)}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Video className="h-12 w-12 text-emerald-500/50 mx-auto" />
                      <p className="text-sm text-muted-foreground">
                        Click to select a video file
                      </p>
                      <p className="text-xs text-muted-foreground/60">
                        MP4, MOV, WebM, AVI, MKV, 3GP — Max 50MB
                      </p>
                    </div>
                  )}
                </div>

                {/* Trim Warning */}
                {trimWarning && (
                  <div className="flex items-center gap-2 mt-2 text-xs text-amber-600 bg-amber-500/10 rounded-lg p-3">
                    <Scissors className="h-4 w-4 shrink-0" />
                    <span>{trimWarning}</span>
                  </div>
                )}
              </div>

              {/* Step 3: Title */}
              <div>
                <label className="text-sm font-bold text-foreground flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white text-xs">
                    3
                  </span>
                  Video Title
                </label>
                <input
                  type="text"
                  value={videoTitle}
                  onChange={(e) => setVideoTitle(e.target.value)}
                  placeholder="Enter a title for your video..."
                  maxLength={200}
                  className="w-full mt-1 px-3 py-2 rounded-lg bg-white/10 border border-white/20 text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                />
              </div>

              {/* Upload Button */}
              <div className="flex items-center gap-3">
                <Button
                  onClick={handleUpload}
                  disabled={
                    !selectedFile ||
                    !videoTitle.trim() ||
                    !selectedProductId ||
                    isUploading ||
                    hasNoProducts
                  }
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  {isUploading ? (
                    <>
                      <div className="h-4 w-4 border-2 border-white/30 border-t-white rounded-full animate-spin mr-2" />
                      {uploadProgress}
                    </>
                  ) : (
                    <>
                      <Upload className="h-4 w-4 mr-2" />
                      Upload Video
                    </>
                  )}
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setShowUploadForm(false);
                    setSelectedFile(null);
                    setPreviewUrl(null);
                    setVideoTitle("");
                    setVideoDuration(0);
                    setSelectedProductId("");
                    setTrimWarning(null);
                    clearMessages();
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Video Gallery Grid */}
      <div className="space-y-4">
        <h3 className="text-lg font-bold text-foreground">
          Your Videos ({myVideos.length})
        </h3>

        {myVideos.length === 0 ? (
          <div className="glass-card rounded-2xl p-12 text-center">
            <Video className="h-16 w-16 text-muted-foreground/30 mx-auto mb-4" />
            <p className="text-muted-foreground">
              No videos yet. Choose a product and upload your first video!
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {myVideos.map((video, i) => (
              <motion.div
                key={video._id}
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.05 }}
                className="glass-card rounded-2xl overflow-hidden group"
              >
                {/* Video Preview */}
                <div className="relative h-48 bg-black/20">
                  {video.videoUrl ? (
                    <video
                      src={video.videoUrl}
                      className="w-full h-full object-cover"
                      preload="metadata"
                    />
                  ) : (
                    <div className="flex items-center justify-center h-full">
                      <Video className="h-12 w-12 text-muted-foreground/30" />
                    </div>
                  )}

                  {/* Duration Badge */}
                  <div className="absolute top-2 right-2 bg-black/60 text-white text-xs px-2 py-1 rounded-lg flex items-center gap-1">
                    <Play className="h-3 w-3" />
                    {formatDuration(video.durationSeconds)}
                  </div>

                  {/* Trimmed Badge */}
                  {video.wasTrimmed && (
                    <div className="absolute top-2 left-2 bg-amber-500/80 text-white text-xs px-2 py-1 rounded-lg flex items-center gap-1">
                      <Scissors className="h-3 w-3" />
                      Trimmed
                    </div>
                  )}

                  {/* Status Badge */}
                  <div className={`absolute ${video.wasTrimmed ? "top-10 left-2" : "top-2 left-2"}`}>
                    {video.status === "posted" && (
                      <span className="bg-emerald-500/80 text-white text-xs px-2 py-1 rounded-lg flex items-center gap-1">
                        <CheckCircle className="h-3 w-3" /> Posted
                      </span>
                    )}
                    {video.status === "ready" && (
                      <span className="bg-blue-500/80 text-white text-xs px-2 py-1 rounded-lg">
                        Ready
                      </span>
                    )}
                    {video.status === "posting" && (
                      <span className="bg-amber-500/80 text-white text-xs px-2 py-1 rounded-lg">
                        Posting...
                      </span>
                    )}
                  </div>
                </div>

                {/* Video Info */}
                <div className="p-4 space-y-2">
                  <h4 className="font-semibold text-foreground truncate">{video.title}</h4>

                  {/* Product Badge */}
                  <div className="flex items-center gap-1.5">
                    <Package className="h-3.5 w-3.5 text-emerald-600" />
                    <span className="text-xs font-medium text-emerald-700">
                      {video.productName}
                    </span>
                    {video.productCategory && (
                      <span className="text-xs text-muted-foreground">
                        · {video.productCategory}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      {getDeviceIcon(video.deviceInfo)}
                      {video.deviceInfo || "Unknown"}
                    </span>
                    <span>{formatFileSize(video.fileSizeBytes)}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Uploaded {new Date(video.uploadedAt).toLocaleDateString()}
                  </p>

                  {/* Posted Platforms */}
                  {video.postedPlatforms.length > 0 && (
                    <div className="flex items-center gap-2 flex-wrap">
                      {video.postedPlatforms.map((p, idx) => (
                        <span
                          key={idx}
                          className={`text-xs px-2 py-0.5 rounded-full ${
                            p.status === "success"
                              ? "bg-emerald-500/10 text-emerald-600"
                              : "bg-red-500/10 text-red-600"
                          }`}
                        >
                          {p.platform}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex items-center gap-2 pt-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1"
                      disabled={video.status !== "ready" || isPosting}
                      onClick={() => {
                        setPostingVideoId(postingVideoId === video._id ? null : String(video._id));
                        setPostTargetId("");
                        clearMessages();
                      }}
                    >
                      <Share2 className="h-3 w-3 mr-1" />
                      {postingVideoId === video._id ? "Cancel" : "Post Now"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleDelete(video._id, video.title)}
                      className="text-red-500 hover:text-red-700 hover:bg-red-500/10"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>

                  {/* Post Now account picker — open under the tapped video */}
                  {postingVideoId === video._id && (
                    <div className="mt-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2">
                      {postTargets.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          No connected accounts yet — connect Facebook, Instagram or TikTok in Social Connections first.
                        </p>
                      ) : (
                        <>
                          <select
                            value={postTargetId}
                            onChange={(e) => setPostTargetId(e.target.value)}
                            className="w-full rounded-lg border border-white/30 bg-background/80 px-3 py-2 text-sm text-foreground"
                          >
                            <option value="">Choose an account…</option>
                            {postTargets.map((t) => (
                              <option key={t.key} value={t.lane === "zernio" ? `zernio:${t.id}` : t.id}>
                                {t.platform} — {t.label}
                              </option>
                            ))}
                          </select>
                          <Button
                            size="sm"
                            onClick={() => handlePostNow(String(video._id), video.title)}
                            disabled={!postTargetId || isPosting}
                            className="w-full bg-gradient-to-r from-emerald-500 to-teal-600 text-white"
                          >
                            {isPosting ? "Scheduling…" : "Post to this account"}
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </div>

      {/* Info Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="glass-card rounded-2xl p-5 space-y-2">
          <h4 className="font-bold text-foreground flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-emerald-600" />
            AI Scheduling
          </h4>
          <p className="text-sm text-muted-foreground">
            After upload, your video is saved and posted to your social accounts at the times the AI
            determines will get the most engagement. Videos longer than 1 minute are automatically
            trimmed to the first 60 seconds.
          </p>
        </div>
        <div className="glass-card rounded-2xl p-5 space-y-2">
          <h4 className="font-bold text-foreground flex items-center gap-2">
            <Share2 className="h-5 w-5 text-emerald-600" />
            Cross-Posting
          </h4>
          <p className="text-sm text-muted-foreground">
            Your videos are rotated alongside AI-generated posts and admin-uploaded promotional
            content. The AI decides the best mix for maximum reach across your Facebook, Instagram,
            and TikTok accounts.
          </p>
        </div>
      </div>
    </motion.div>
  );
}
