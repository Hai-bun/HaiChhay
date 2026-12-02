import { useState, useEffect } from "react";
import { sendTelegramMessage, getTelegramConfig, saveTelegramConfig } from "@/lib/telegram";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Users,
  Palette,
  Heart,
  Calendar,
  MapPin,
  Camera,
  Gift,
  Crop,
  Copy,
  Send,
  Trash2,
  Plus,
  ExternalLink,
  Save,
  Check,
  MessageSquare,
  Layout,
  Bot,
  Share2,
  Sparkles,
  Clock,
  BookHeart,
  ScrollText,
  LogOut,
  Download,
  UserCheck,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { SCHEDULE_ICONS } from "@/lib/scheduleIcons";
import { getDateParts, toKhmerDigits } from "@/lib/weddingFormat";
import {
  getWeddingData,
  getOwnWeddingId,
  getManagedWeddingId,
  saveWeddingData,
  addGuest,
  deleteGuest,
  generateGuestId,
  WeddingData,
  Guest,
  RSVPResponse,
  TemplateType,
  ScheduleItem,
} from "@/lib/weddingStore";
import {
  getAccountAccess,
  listUserApprovals,
  setUserApproval,
  type ApprovalStatus,
  type UserApproval,
} from "@/lib/approval";
import { uploadWeddingImage, deleteWeddingImage } from "@/lib/storage";
import { optimizeStoredPhotos } from "@/lib/optimizeExisting";
import { ThemeSelector } from "@/components/admin/ThemeSelector";
import { ImageCropDialog } from "@/components/admin/ImageCropDialog";
import { FloralDecorSelector } from "@/components/admin/FloralDecorSelector";
import { LocationStyleSelector } from "@/components/admin/LocationStyleSelector";
import { GalleryLayoutSelector } from "@/components/admin/GalleryLayoutSelector";
import { ImageSlotPicker } from "@/components/admin/ImageSlotPicker";
import { ImageMultiPicker } from "@/components/admin/ImageMultiPicker";
import { TemplateSelector } from "@/components/admin/TemplateSelector";
import { ThemeType, applyTheme } from "@/lib/themeConfig";

const Admin = () => {
  const navigate = useNavigate();
  const [data, setData] = useState<WeddingData | null>(null);
  const [newGuestName, setNewGuestName] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  // Guest managers (see the guest_managers migration) only get the Guests tab.
  const [guestOnly, setGuestOnly] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  // The wedding this account edits: its own, or (guest manager) the one it was given.
  const [weddingId, setWeddingId] = useState<string | null>(null);
  // New accounts wait here until an admin approves them (see the user_approval migration).
  const [accessStatus, setAccessStatus] = useState<ApprovalStatus | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [approvals, setApprovals] = useState<UserApproval[]>([]);

  useEffect(() => {
    const loadWeddingData = async () => {
      const { data: session } = await supabase.auth.getSession();
      const uid = session?.session?.user?.id;
      setUserId(uid ?? null);
      const access = await getAccountAccess();
      setIsAdmin(access.isAdmin);
      setAccessStatus(access.status ?? "pending");
      if (access.status !== "approved") return;

      // A guest manager works inside someone else's wedding; everyone else owns
      // theirs (a new account gets an empty one on first visit).
      const managed = uid ? await getManagedWeddingId() : null;
      setGuestOnly(Boolean(managed));
      const wid = managed ?? (await getOwnWeddingId());
      const weddingData = wid ? await getWeddingData(wid) : null;
      if (!wid || !weddingData) {
        toast.error("Unable to load your wedding. Please sign in again.");
        return;
      }
      setWeddingId(wid);
      const tg = await getTelegramConfig(wid);
      if (tg) weddingData.telegramConfig = tg;
      setData(weddingData);
      applyTheme(weddingData.theme as ThemeType, {
        headingFont: weddingData.headingFont,
        bodyFont: weddingData.bodyFont,
        nameFont: weddingData.nameFont,
        fontFiles: weddingData.customFonts,
        colors: weddingData.textColors,
      });
    };

    loadWeddingData();
  }, []);

  useEffect(() => {
    if (!data) return;
    applyTheme(data.theme as ThemeType, {
      headingFont: data.headingFont,
      bodyFont: data.bodyFont,
      nameFont: data.nameFont,
      fontFiles: data.customFonts,
      colors: data.textColors,
    });
  }, [data?.theme, data?.headingFont, data?.bodyFont, data?.nameFont, data?.customFonts, data?.textColors]);

  const handleSave = async () => {
    if (!data || !weddingId) return;
    setIsSaving(true);
    const success = await saveWeddingData(weddingId, data);
    setIsSaving(false);
    if (success) {
      const tgSaved = await saveTelegramConfig(weddingId, data.telegramConfig);
      if (tgSaved) toast.success("Settings saved successfully!");
      else toast.warning("Settings saved, but the Telegram settings could not be saved. Check that you are still signed in, then press Save again.");
      // Reload data from database to ensure persistence
      const updated = await getWeddingData(weddingId);
      if (updated) {
        updated.telegramConfig = (await getTelegramConfig(weddingId)) ?? data.telegramConfig;
        setData(updated);
      }
    } else {
      toast.error("Failed to save settings. Please try again.");
    }
  };

  // Several guests at once: separate the names with ";" (or one per line).
  const handleAddGuest = async () => {
    if (!data || !weddingId) return;
    const seen = new Set<string>();
    const names = newGuestName
      .split(/[;；\n]+/)
      .map((n) => n.trim())
      .filter((n) => {
        const key = n.toLowerCase();
        if (!n || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 100);

    if (names.length === 0) {
      toast.error("Please enter a guest name");
      return;
    }

    const added: Guest[] = [];
    const failed: string[] = [];
    for (const name of names) {
      const guest = await addGuest(weddingId, name);
      if (guest) added.push(guest);
      else failed.push(name);
    }

    if (added.length > 0) {
      setData((prev) => (prev ? { ...prev, guests: [...prev.guests, ...added] } : prev));
    }
    // Keep only the names that failed in the box so they can be retried.
    setNewGuestName(failed.join("; "));

    if (failed.length === 0) {
      toast.success(added.length === 1 ? "Guest added successfully!" : `${added.length} guests added`);
    } else if (added.length === 0) {
      toast.error("Unable to add guests. Please try again.");
    } else {
      toast.warning(`${added.length} added, ${failed.length} failed: ${failed.join(", ")}`);
    }
  };

  const handleDeleteGuest = async (id: string) => {
    if (!data) return;
    const success = await deleteGuest(id);
    if (!success) {
      toast.error("Unable to remove guest. Please try again.");
      return;
    }

    setData({ ...data, guests: data.guests.filter((g) => g.id !== id) });
    toast.success("Guest removed");
  };

  useEffect(() => {
    if (isAdmin) listUserApprovals().then(setApprovals);
  }, [isAdmin]);

  const handleDecision = async (target: UserApproval, status: ApprovalStatus) => {
    const ok = await setUserApproval(target.userId, status);
    if (!ok) {
      toast.error("Unable to update this account. Please try again.");
      return;
    }
    setApprovals((prev) =>
      prev.map((a) => (a.userId === target.userId ? { ...a, status } : a)),
    );
    const done = { approved: "approved", rejected: "rejected", inactive: "deactivated", pending: "set to pending" }[status];
    toast.success(`${target.email} ${done}`);
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast.success("Link copied to clipboard!");
  };

  const [optimizing, setOptimizing] = useState(false);
  const [optimizeProgress, setOptimizeProgress] = useState("");

  const handleOptimizePhotos = async () => {
    if (!data || optimizing) return;
    setOptimizing(true);
    try {
      const result = await optimizeStoredPhotos(data, (done, total) =>
        setOptimizeProgress(`${done}/${total}`),
      );
      if (result.replaced === 0) {
        toast.success("Your photos are already a good size.");
        return;
      }
      setData(result.data);
      const mb = (n: number) => (n / 1048576).toFixed(1);
      toast.success(
        `Optimised ${result.replaced} photos (${mb(result.beforeBytes)} MB → ${mb(result.afterBytes)} MB). Press Save to apply.`,
      );
    } catch (e) {
      console.error(e);
      toast.error("Could not optimise the photos. Please try again.");
    } finally {
      setOptimizing(false);
      setOptimizeProgress("");
    }
  };

  // A ready-to-send message (Khmer) with the guest's own name and link.
  // Formal for elders / colleagues / general guests, friendly for close friends.
  const copyInviteMessage = async (guest: Guest, style: "formal" | "friendly" = "formal") => {
    if (!data) return;
    const groom = data.groomNameKh || data.groomName;
    const bride = data.brideNameKh || data.brideName;
    let date = "";
    if (data.weddingDate) {
      const p = getDateParts(data.weddingDate, "km");
      date = `${toKhmerDigits(new Date(`${data.weddingDate}T00:00:00`).getDate())} ខែ ${p.month} ឆ្នាំ${p.year}`;
    }
    // Plain text for apps that ignore formatting, plus HTML so the guest name,
    // couple names and date stay bold when pasted into apps that keep it.
    const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    // Friendly voice is the groom speaking ("ខ្ញុំ និង …"), so the bride appears by her first name.
    const brideShort = bride.trim().split(/s+/).pop() || bride;
    const friendly = (bold: (v: string) => string) => [
      `សួស្តី ${bold(guest.name)} ❤️`,
      "",
      "ថ្ងៃពិសេសរបស់ពួកយើងបានមកដល់ហើយ! 💍",
      `ខ្ញុំ និង ${brideShort} សូមអញ្ជើញអ្នកមកចូលរួមអបអរសាទរក្នុងពិធីអាពាហ៍ពិពាហ៍របស់ពួកយើង${date ? ` នៅថ្ងៃទី ${bold(date)}` : ""}។`,
      "",
      "មកចូលរួមសប្បាយរីករាយ និងចែករំលែកអនុស្សាវរីយ៍ដ៏មានន័យជាមួយពួកយើងណា! 🥂",
      "",
      "📩 សូមចុចតំណភ្ជាប់ខាងក្រោម ដើម្បីមើលសំបុត្រអញ្ជើញ ទីតាំង និងកម្មវិធីលម្អិត៖",
      `🔗 ${guest.inviteUrl}`,
      "",
      "រង់ចាំជួបអ្នកក្នុងថ្ងៃពិសេសរបស់ពួកយើងណា! ❤️🙏",
    ];
    const formal = (bold: (v: string) => string) => [
      `សូមគោរពអញ្ជើញ ${bold(guest.name)} 💐`,
      "",
      `យើងខ្ញុំមានកិត្តិយសសូមគោរពអញ្ជើញ ${bold(guest.name)} ចូលរួមជាកិត្តិយសក្នុងពិធីអាពាហ៍ពិពាហ៍របស់យើងខ្ញុំ ${bold(`${groom} និង ${bride}`)}${date ? ` ដែលនឹងប្រព្រឹត្តទៅនៅថ្ងៃទី ${bold(date)}` : ""}។`,
      "",
      "សូមចុចតំណភ្ជាប់ខាងក្រោម ដើម្បីទស្សនាសំបុត្រអញ្ជើញ ពិនិត្យទីតាំង និងមើលកម្មវិធីលម្អិត៖",
      "",
      `🔗 ${guest.inviteUrl}`,
      "",
      "យើងខ្ញុំសង្ឃឹមយ៉ាងមុតមាំថា នឹងបានទទួលវត្តមានដ៏មានកិត្តិយសរបស់អ្នក ក្នុងឱកាសដ៏ពិសេសនេះ។",
      "",
      "សូមអរគុណ និងសូមគោរពអញ្ជើញដោយក្តីសោមនស្សរីករាយ 🙏❤️",
    ];
    const lines = style === "friendly" ? friendly : formal;
    const text = lines((v) => v).join("\n");
    const html = lines((v) => `<b>${esc(v)}</b>`)
      .map((l) => (l.startsWith("🔗 http") ? `🔗 <a href="${esc(l.slice(3))}">${esc(l.slice(3))}</a>` : l))
      .join("<br>");
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([text], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        }),
      ]);
    } catch {
      await navigator.clipboard.writeText(text);
    }
    toast.success(style === "friendly" ? "Friendly message copied!" : "Formal message copied!");
  };

  const addScheduleItem = () => {
    if (!data) return;
    const item: ScheduleItem = {
      id: generateGuestId(),
      time: "",
      title: "",
      description: "",
    };
    setData({
      ...data,
      schedule: { ...data.schedule, items: [...data.schedule.items, item] },
    });
  };

  const updateScheduleItem = (
    index: number,
    field: keyof ScheduleItem,
    value: string,
  ) => {
    if (!data) return;
    const items = data.schedule.items.map((item, i) =>
      i === index ? { ...item, [field]: value } : item,
    );
    setData({ ...data, schedule: { ...data.schedule, items } });
  };

  const removeScheduleItem = (index: number) => {
    if (!data) return;
    const items = data.schedule.items.filter((_, i) => i !== index);
    setData({ ...data, schedule: { ...data.schedule, items } });
  };

  const MAX_IMAGE_BYTES = Infinity; // no client-side size limit
  const ALLOWED_IMAGE_TYPES = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
  ];

  const validateImageFile = (file: File): boolean => {
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      toast.error(
        `${file.name}: only JPEG, PNG, WebP, or GIF images are allowed`,
      );
      return false;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      toast.error(`${file.name}: file exceeds the 5MB limit`);
      return false;
    }
    return true;
  };

  // Verify the file's real content matches an allowed image magic-number signature.
  const verifyImageMagicBytes = (file: File): Promise<boolean> =>
    new Promise((resolve) => {
      const reader = new FileReader();
      reader.onerror = () => resolve(false);
      reader.onload = () => {
        const buf = reader.result as ArrayBuffer;
        const b = new Uint8Array(buf);
        const isJpeg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
        const isPng =
          b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
        const isGif = b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46;
        const isWebp =
          b[0] === 0x52 &&
          b[1] === 0x49 &&
          b[2] === 0x46 &&
          b[3] === 0x46 &&
          b[8] === 0x57 &&
          b[9] === 0x45 &&
          b[10] === 0x42 &&
          b[11] === 0x50;
        resolve(isJpeg || isPng || isGif || isWebp);
      };
      reader.readAsArrayBuffer(file.slice(0, 12));
    });

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    for (const file of Array.from(files)) {
      if (!validateImageFile(file)) continue;
      if (!(await verifyImageMagicBytes(file))) {
        toast.error(`${file.name}: file content is not a valid image`);
        continue;
      }
      const publicUrl = await uploadWeddingImage(file, "photos");
      if (!publicUrl) {
        toast.error(`${file.name}: upload failed`);
        continue;
      }
      setData((prev) => ({ ...prev, photos: [...prev.photos, publicUrl] }));
    }
    e.target.value = "";
  };

  // Fonts installed only on the admin's PC (e.g. a Khmer display font) can't
  // load on guests' phones, so the font file itself is uploaded and served.
  const handleMusicUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("audio/")) {
      toast.error(`${file.name}: please choose an audio file (mp3, m4a, wav)`);
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      toast.error(`${file.name}: file is over 15 MB, please use a shorter or smaller song`);
      return;
    }
    const url = await uploadWeddingImage(file, "music");
    if (!url) {
      toast.error(`${file.name}: upload failed`);
      return;
    }
    if (data?.musicUrl) await deleteWeddingImage(data.musicUrl);
    setData((prev) => (prev ? { ...prev, musicUrl: url } : prev));
    toast.success("Song uploaded — press Save to keep it");
  };

  const handleFontUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) {
      toast.error("Choose a .ttf, .otf, .woff or .woff2 font file");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Font file is too large (max 5 MB)");
      return;
    }
    const family = file.name
      .replace(/\.[^.]+$/, "")
      .replace(/[_]+/g, " ")
      .trim();
    const url = await uploadWeddingImage(file, "fonts");
    if (!url) {
      toast.error(`${file.name}: upload failed`);
      return;
    }
    setData((prev) => ({
      ...prev,
      customFonts: [
        ...(prev.customFonts ?? []).filter((f) => f.family !== family),
        { family, url },
      ],
    }));
    toast.success(`Font "${family}" uploaded. Type this exact name in a font field.`);
  };

  // KHQR: the picked file goes through a crop dialog first so extra margins
  // around a screenshot can be trimmed before upload.
  const [khqrCrop, setKhqrCrop] = useState<{
    src: string;
    name: string;
    type: string;
    file: File | null;
  } | null>(null);

  const closeKhqrCrop = () => {
    if (khqrCrop?.file) URL.revokeObjectURL(khqrCrop.src);
    setKhqrCrop(null);
  };

  const saveKhqrFile = async (file: File) => {
    const publicUrl = await uploadWeddingImage(file, "khqr");
    if (!publicUrl) {
      toast.error(`${file.name}: upload failed`);
      return;
    }
    if (data.khqrImage) {
      await deleteWeddingImage(data.khqrImage);
    }
    setData((prev) => ({ ...prev, khqrImage: publicUrl }));
    closeKhqrCrop();
    toast.success("KHQR image saved");
  };

  const handleKHQRUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!validateImageFile(file)) return;
    if (!(await verifyImageMagicBytes(file))) {
      toast.error(`${file.name}: file content is not a valid image`);
      return;
    }
    setKhqrCrop({
      src: URL.createObjectURL(file),
      name: file.name,
      type: file.type,
      file,
    });
  };

  const handleMonogramUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!validateImageFile(file)) {
      e.target.value = "";
      return;
    }
    if (!(await verifyImageMagicBytes(file))) {
      toast.error(`${file.name}: file content is not a valid image`);
      e.target.value = "";
      return;
    }
    const publicUrl = await uploadWeddingImage(file, "monogram");
    if (!publicUrl) {
      toast.error(`${file.name}: upload failed`);
      e.target.value = "";
      return;
    }
    if (data.monogramImage) {
      await deleteWeddingImage(data.monogramImage);
    }
    setData((prev) => ({ ...prev, monogramImage: publicUrl }));
    e.target.value = "";
    toast.success("Monogram uploaded");
  };

  const handleBackgroundMediaUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const ALLOWED_BACKGROUND_TYPES = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "video/mp4",
      "video/webm",
      "video/ogg",
    ];

    if (!ALLOWED_BACKGROUND_TYPES.includes(file.type)) {
      toast.error(
        `${file.name}: only JPG, PNG, WebP, GIF, MP4, WebM, or OGG files are allowed`,
      );
      e.target.value = "";
      return;
    }

    if (!file.type.startsWith("video/")) {
      if (!(await verifyImageMagicBytes(file))) {
        toast.error(`${file.name}: file content is not a valid image`);
        e.target.value = "";
        return;
      }
    }

    const publicUrl = await uploadWeddingImage(file, "background");
    if (!publicUrl) {
      toast.error(`${file.name}: upload failed`);
      e.target.value = "";
      return;
    }

    if (data?.backgroundImage) {
      await deleteWeddingImage(data.backgroundImage);
    }

    setData((prev) => ({ ...prev, backgroundImage: publicUrl }));
    e.target.value = "";
    toast.success("Background media uploaded successfully");
  };

  const removePhoto = async (index: number) => {
    const photoUrl = data.photos[index];
    if (photoUrl) {
      await deleteWeddingImage(photoUrl);
    }
    setData((prev) => ({
      ...prev,
      photos: prev.photos.filter((_, i) => i !== index),
    }));
  };

  const testTelegramBot = async () => {
    if (!data.telegramConfig.botToken || !data.telegramConfig.chatId) {
      toast.error("Please enter bot token and chat ID first");
      return;
    }

    const result = await sendTelegramMessage(
      data.telegramConfig.botToken,
      data.telegramConfig.chatId,
      "🎉 <b>Test Message</b>\n\nYour Telegram bot is configured correctly! RSVP responses will be sent here.",
    );
    if (result.ok) {
      toast.success("Test message sent! Check your Telegram.");
    } else {
      toast.error(`Telegram: ${result.error}`);
    }
  };

  if (accessStatus && accessStatus !== "approved") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-4">
        <div className="max-w-md text-center space-y-4">
          <h1 className="font-serif text-2xl text-foreground">
            {accessStatus === "rejected"
              ? "Account not approved"
              : accessStatus === "inactive"
                ? "Account inactive"
                : "Waiting for approval"}
          </h1>
          <p className="text-muted-foreground">
            {accessStatus === "rejected"
              ? "Your request was not approved. Please contact the administrator."
              : accessStatus === "inactive"
                ? "Your account has been deactivated. Please contact the administrator."
                : "Your account was created. You can start once the administrator approves it."}
          </p>
          <Button
            variant="outline"
            onClick={async () => {
              await supabase.auth.signOut();
              navigate("/signin");
            }}>
            Sign out
          </Button>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center text-muted-foreground">
          Loading wedding settings...
        </div>
      </div>
    );
  }

  // A guest manager only sees the guests they added themselves.
  const visibleGuests = guestOnly
    ? data.guests.filter((g) => g.createdBy === userId)
    : data.guests;

  const handleExportGuests = async () => {
    try {
      const ExcelJS = (await import("exceljs")).default;
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet("Guests");
      sheet.columns = [
        { header: "No", key: "no", width: 6 },
        { header: "Name", key: "name", width: 32 },
        { header: "Invitation Link", key: "link", width: 70 },
      ];
      sheet.getRow(1).font = { bold: true };
      visibleGuests.forEach((g, i) =>
        sheet.addRow({ no: i + 1, name: g.name, link: g.inviteUrl }),
      );
      const buffer = await workbook.xlsx.writeBuffer();
      const url = URL.createObjectURL(
        new Blob([buffer], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "guests.xlsx";
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error("Unable to export guests. Please try again.");
    }
  };

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="sticky top-0 z-50 bg-card border-b border-border shadow-sm">
        <div className="container mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Heart className="w-8 h-8 text-primary" fill="currentColor" />
            <div>
              <h1 className="font-serif text-xl font-semibold text-foreground">
                Wedding Admin
              </h1>
              <p className="text-xs text-muted-foreground">
                Manage your invitation
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              onClick={() =>
                window.open(`/w/${data.slug ?? weddingId}?template=${data.template}`, "_blank")
              }
              className="hidden sm:flex">
              <ExternalLink className="w-4 h-4 mr-2" />
              Preview
            </Button>
            {!guestOnly && (
              <Button
                onClick={handleSave}
                disabled={isSaving}
                className="bg-primary hover:bg-primary/90">
                {isSaving ? (
                  <Check className="w-4 h-4 mr-2" />
                ) : (
                  <Save className="w-4 h-4 mr-2" />
                )}
                {isSaving ? "Saved!" : "Save"}
              </Button>
            )}
            <Button
              variant="outline"
              onClick={async () => {
                await supabase.auth.signOut();
                navigate("/");
              }}>
              <LogOut className="w-4 h-4 sm:mr-2" />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="container mx-auto px-4 py-8">
        <Tabs defaultValue="guests" className="space-y-6">
          {/* Guest managers see only the first (Guests) tab; the other tabs never mount. */}
          <TabsList
            className={`grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-12 gap-2 h-auto bg-transparent ${
              guestOnly ? "[&>button:not(:first-child)]:hidden" : ""
            }`}>
            <TabsTrigger
              value="guests"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <Users className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">Guests</span>
            </TabsTrigger>
            <TabsTrigger
              value="template"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <Layout className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">Template</span>
            </TabsTrigger>
            <TabsTrigger
              value="theme"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <Palette className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">Theme</span>
            </TabsTrigger>
            <TabsTrigger
              value="animations"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <Sparkles className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">Animations</span>
            </TabsTrigger>
            <TabsTrigger
              value="couple"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <Heart className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">Couple</span>
            </TabsTrigger>
            <TabsTrigger
              value="story"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <BookHeart className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">Story</span>
            </TabsTrigger>
            <TabsTrigger
              value="schedule"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <Clock className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">Schedule</span>
            </TabsTrigger>
            <TabsTrigger
              value="invitation"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <ScrollText className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">Message</span>
            </TabsTrigger>
            <TabsTrigger
              value="date"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <Calendar className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">Date</span>
            </TabsTrigger>
            <TabsTrigger
              value="location"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <MapPin className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">Location</span>
            </TabsTrigger>
            <TabsTrigger
              value="photos"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <Camera className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">Photos</span>
            </TabsTrigger>
            <TabsTrigger
              value="gift"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <Gift className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">Gift</span>
            </TabsTrigger>
            <TabsTrigger
              value="social"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <Share2 className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">Social</span>
            </TabsTrigger>
            <TabsTrigger
              value="telegram"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <Bot className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">Telegram</span>
            </TabsTrigger>
            <TabsTrigger
              value="responses"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              <MessageSquare className="w-4 h-4 mr-2" />
              <span className="hidden sm:inline">RSVPs</span>
            </TabsTrigger>
            {isAdmin && (
              <TabsTrigger
                value="users"
                className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
                <UserCheck className="w-4 h-4 mr-2" />
                <span className="hidden sm:inline">Users</span>
              </TabsTrigger>
            )}
          </TabsList>

          {/* Guests Tab */}
          <TabsContent value="guests">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">Guest Management</CardTitle>
                <CardDescription>
                  Create and manage guest invitation links
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Add Guest */}
                <div className="flex gap-3">
                  <Input
                    placeholder="Guest name, or several separated by ;  (e.g., Mr. Sok Dara; Mrs. Chan Nary)"
                    value={newGuestName}
                    onChange={(e) => setNewGuestName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleAddGuest()}
                  />
                  <Button
                    onClick={handleAddGuest}
                    className="bg-primary hover:bg-primary/90">
                    <Plus className="w-4 h-4 mr-2" />
                    Add
                  </Button>
                </div>

                <div className="flex items-center justify-between">
                  <p className="text-sm text-muted-foreground">
                    {visibleGuests.length} guest{visibleGuests.length === 1 ? "" : "s"}
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={visibleGuests.length === 0}
                    onClick={handleExportGuests}>
                    <Download className="w-4 h-4 mr-2" />
                    Export as Excel
                  </Button>
                </div>

                {/* Guest List */}
                <div className="space-y-3">
                  {visibleGuests.length === 0 ? (
                    <p className="text-center text-muted-foreground py-8">
                      No guests added yet. Add your first guest above.
                    </p>
                  ) : (
                    visibleGuests.map((guest: Guest, index: number) => (
                      <div
                        key={guest.id}
                        className="flex flex-col gap-3 p-4 bg-muted/50 rounded-lg sm:flex-row sm:items-center sm:justify-between">
                        <span className="text-sm font-medium text-muted-foreground w-8 shrink-0">
                          {index + 1}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-foreground truncate">
                            {guest.name}
                          </p>
                          <p className="text-sm text-muted-foreground truncate">
                            {guest.inviteUrl}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 sm:ml-4 sm:flex-nowrap sm:shrink-0">
                          <Button
                            variant="outline"
                            size="sm"
                            title="Copy link"
                            onClick={() => copyToClipboard(guest.inviteUrl)}>
                            <Copy className="w-4 h-4" />
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            title="Copy formal invitation message (elders, colleagues, general guests)"
                            onClick={() => copyInviteMessage(guest, "formal")}>
                            <Send className="w-4 h-4 mr-1" />
                            <span className="text-xs">Formal</span>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            title="Copy friendly invitation message (close friends)"
                            onClick={() => copyInviteMessage(guest, "friendly")}>
                            <Send className="w-4 h-4 mr-1" />
                            <span className="text-xs">Friend</span>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              window.open(guest.inviteUrl, "_blank")
                            }>
                            <ExternalLink className="w-4 h-4" />
                          </Button>
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => handleDeleteGuest(guest.id)}>
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Template Tab */}
          <TabsContent value="template">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">
                  Invitation Template
                </CardTitle>
                <CardDescription>
                  Choose a professional template layout for your invitation
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-4">
                  <div>
                    <Label htmlFor="showHeaderNav" className="text-base">
                      Header navigation
                    </Label>
                    <p className="text-sm text-muted-foreground mt-1">
                      A sticky top bar with links to Couple, Story, Location,
                      Schedule, Gallery, Gift and RSVP. Turn off for a clean
                      page without a menu.
                    </p>
                  </div>
                  <Switch
                    id="showHeaderNav"
                    checked={data.showHeaderNav ?? true}
                    onCheckedChange={(checked) =>
                      setData({ ...data, showHeaderNav: checked })
                    }
                  />
                </div>
                <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-4">
                  <div>
                    <Label htmlFor="rsvpEnabled" className="text-base">
                      RSVP section
                    </Label>
                    <p className="text-sm text-muted-foreground mt-1">
                      The attendance form and guest wishes near the end of the
                      invitation. Turn off to hide it (and its menu link).
                    </p>
                  </div>
                  <Switch
                    id="rsvpEnabled"
                    checked={data.rsvpEnabled ?? true}
                    onCheckedChange={(checked) => setData({ ...data, rsvpEnabled: checked })}
                  />
                </div>
                <div className="space-y-3 rounded-lg border border-border p-4">
                  <div>
                    <Label className="text-base">Floral decoration</Label>
                    <p className="text-sm text-muted-foreground mt-1">
                      Flowers in the top-left and bottom-right corners of the
                      Couple, Story, Location, Schedule, Gift and RSVP sections.
                    </p>
                  </div>
                  <FloralDecorSelector
                    value={data.floralDecor ?? "none"}
                    onChange={(floralDecor) => setData({ ...data, floralDecor })}
                  />
                </div>
                <div className="space-y-3 rounded-lg border border-border p-4">
                  <div>
                    <Label className="text-base">Location style</Label>
                    <p className="text-sm text-muted-foreground mt-1">
                      How the map and the location photo are laid out.
                    </p>
                  </div>
                  <LocationStyleSelector
                    value={data.locationStyle ?? "card"}
                    onChange={(locationStyle) => setData({ ...data, locationStyle })}
                  />
                </div>
                <div className="rounded-lg border border-border p-4">
                  <ImageSlotPicker
                    label="Location photo"
                    description="A photo shown beside the map in the Location section. Auto uses one of your gallery photos."
                    value={data.sectionImages?.location ?? ""}
                    options={[...data.photos]}
                    onChange={(url) =>
                      setData({
                        ...data,
                        sectionImages: { ...data.sectionImages, location: url },
                      })
                    }
                  />
                </div>
                <div className="space-y-3 rounded-lg border border-border p-4">
                  <div>
                    <Label className="text-base">Background song</Label>
                    <p className="text-sm text-muted-foreground mt-1">
                      Plays after the guest taps “Open invitation”, with a
                      mute button on the invite and invitation pages. Upload an
                      mp3 (max 15 MB) or paste a link.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      value={data.musicUrl ?? ""}
                      onChange={(e) => setData({ ...data, musicUrl: e.target.value })}
                      placeholder="https://…/song.mp3"
                    />
                    <label className="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md border border-input px-4 py-2 text-sm font-medium hover:bg-accent">
                      Upload song
                      <input
                        type="file"
                        accept="audio/*"
                        className="hidden"
                        onChange={handleMusicUpload}
                      />
                    </label>
                  </div>
                  {data.musicUrl && (
                    <div className="space-y-2">
                      <audio controls preload="none" src={data.musicUrl} className="w-full" />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={async () => {
                          await deleteWeddingImage(data.musicUrl);
                          setData({ ...data, musicUrl: "" });
                        }}>
                        Remove song
                      </Button>
                    </div>
                  )}
                </div>
                <div className="rounded-lg border border-border p-4">
                  <ImageSlotPicker
                    label="Cover seal photo"
                    description="The round picture at the top of the cover page that guests see first. “Auto” shows the heart icon."
                    autoLabel="Heart"
                    value={data.sectionImages?.seal ?? ""}
                    options={[data.monogramImage, data.backgroundImage, ...data.photos]}
                    onChange={(url) =>
                      setData({
                        ...data,
                        sectionImages: { ...data.sectionImages, seal: url },
                      })
                    }
                  />
                </div>

                {data.template === "aurora" && (
                  <div className="space-y-5 rounded-lg border border-border p-4">
                    <div>
                      <Label className="text-base">Template images</Label>
                      <p className="text-sm text-muted-foreground mt-1">
                        Choose which of your photos goes in each spot of the
                        Motion Showcase template. “Auto” lets the template pick.
                      </p>
                    </div>
                    {(
                      [
                        [
                          "hero",
                          "Hero photo",
                          "The full-screen photo behind the couple's names.",
                          [data.backgroundImage, ...data.photos],
                        ],
                        [
                          "heroSide",
                          "Hero opening background",
                          "Shown at the sides while the hero photo opens. Auto uses the hero photo. Set the blur below.",
                          [data.backgroundImage, ...data.photos],
                        ],
                      ] as const
                    ).map(([key, label, description, options]) => (
                      <ImageSlotPicker
                        key={key}
                        label={label}
                        description={description}
                        value={data.sectionImages?.[key] ?? ""}
                        options={[...options]}
                        onChange={(url) =>
                          setData({
                            ...data,
                            sectionImages: {
                              ...data.sectionImages,
                              [key]: url,
                            },
                          })
                        }
                      />
                    ))}

                    <div className="space-y-3">
                      <div>
                        <Label className="text-base">Opening time</Label>
                        <p className="text-sm text-muted-foreground mt-1">
                          How many seconds the hero photo takes to open from the centre outward.
                        </p>
                      </div>
                      <div className="space-y-2">
                        <Slider
                          min={1}
                          max={10}
                          step={0.5}
                          value={[data.sectionImages?.heroOpenSeconds ?? 6.5]}
                          onValueChange={([v]) =>
                            setData({ ...data, sectionImages: { ...data.sectionImages, heroOpenSeconds: v } })
                          }
                        />
                        <div className="flex justify-between text-xs text-muted-foreground">
                          <span>Fast (1s)</span>
                          <span>{data.sectionImages?.heroOpenSeconds ?? 6.5}s</span>
                          <span>Slow (10s)</span>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <Label className="text-base">Opening side blur</Label>
                        <p className="text-sm text-muted-foreground mt-1">
                          How blurred the side photo is while the hero photo opens from the
                          centre. 0 is sharp.
                        </p>
                      </div>
                      <div className="space-y-2">
                        <Slider
                          min={0}
                          max={40}
                          step={1}
                          value={[data.sectionImages?.heroSideBlur ?? 0]}
                          onValueChange={([v]) =>
                            setData({ ...data, sectionImages: { ...data.sectionImages, heroSideBlur: v } })
                          }
                        />
                        <div className="flex justify-between text-xs text-muted-foreground">
                          <span>Sharp</span>
                          <span>{data.sectionImages?.heroSideBlur ?? 0}px</span>
                          <span>Very blurred</span>
                        </div>
                      </div>
                    </div>

                    {(() => {
                      const heroUrl =
                        data.sectionImages?.hero || data.backgroundImage || data.photos[0] || "";
                      const focus = data.sectionImages?.heroFocus ?? 50;
                      const isVideo = /\.(mp4|webm|mov)(\?|$)/i.test(heroUrl);
                      return (
                        <div className="space-y-3">
                          <div>
                            <Label className="text-base">Hero photo position on phones</Label>
                            <p className="text-sm text-muted-foreground mt-1">
                              A tall phone screen shows only a slice of a wide photo. Slide left or
                              right until both of you are inside the frame. Computers still show the
                              whole photo.
                            </p>
                          </div>
                          <div className="flex items-center gap-4">
                            {heroUrl && !isVideo && (
                              <div className="w-20 shrink-0 overflow-hidden rounded-md border border-border" style={{ aspectRatio: "9 / 19" }}>
                                <img
                                  src={heroUrl}
                                  alt=""
                                  className="h-full w-full object-cover"
                                  style={{ objectPosition: `${focus}% 50%` }}
                                />
                              </div>
                            )}
                            <div className="flex-1 space-y-2">
                              <Slider
                                min={0}
                                max={100}
                                step={1}
                                value={[focus]}
                                onValueChange={([v]) =>
                                  setData({ ...data, sectionImages: { ...data.sectionImages, heroFocus: v } })
                                }
                              />
                              <div className="flex justify-between text-xs text-muted-foreground">
                                <span>Left</span>
                                <span>{focus}%</span>
                                <span>Right</span>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    <ImageMultiPicker
                      label="Save the Date photos"
                      description="A pile of polaroids next to the date and countdown. They flick through on their own, in the order you tap them."
                      value={data.sectionImages?.polaroidList ?? []}
                      options={data.photos}
                      onChange={(polaroidList) =>
                        setData({
                          ...data,
                          sectionImages: { ...data.sectionImages, polaroidList },
                        })
                      }
                    />
                  </div>
                )}


                <TemplateSelector
                  selectedTemplate={data.template}
                  onTemplateChange={(template) => {
                    setData({ ...data, template });
                    toast.success(`Template changed to ${template}`);
                  }}
                />

                {/* Welcome Popup Settings */}
                <div className="border-t pt-6 space-y-4">
                  <h3 className="font-medium text-foreground">Welcome Popup</h3>
                  <div className="flex items-center space-x-3">
                    <Switch
                      id="welcomePopupEnabled"
                      checked={data.welcomePopupEnabled}
                      onCheckedChange={(checked) =>
                        setData({ ...data, welcomePopupEnabled: checked })
                      }
                    />
                    <Label htmlFor="welcomePopupEnabled">
                      Show welcome popup when guests open invitation
                    </Label>
                  </div>

                  {data.welcomePopupEnabled && (
                    <div className="space-y-2">
                      <Label htmlFor="welcomePopupMessage">Popup Message</Label>
                      <Textarea
                        id="welcomePopupMessage"
                        value={data.welcomePopupMessage}
                        onChange={(e) =>
                          setData({
                            ...data,
                            welcomePopupMessage: e.target.value,
                          })
                        }
                        placeholder="Welcome message for guests..."
                        rows={3}
                      />
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Theme Tab */}
          <TabsContent value="theme">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">Theme & Style</CardTitle>
                <CardDescription>
                  Choose a visual theme for your wedding invitation
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <ThemeSelector
                  selectedTheme={data.theme as ThemeType}
                  onThemeChange={(theme) => {
                    setData({ ...data, theme });
                    applyTheme(theme);
                    toast.success(`Theme changed to ${theme}`);
                  }}
                />

                <div className="p-3 rounded-lg border border-primary/20 bg-primary/5 text-sm text-muted-foreground">
                  <strong className="text-foreground">Note:</strong> The Royal,
                  Editorial, Botanical and Split templates come with their own
                  built-in colors — for those, the theme mainly changes the
                  fonts. The theme colors fully apply to the Classic, Modern,
                  Elegant, Romantic and Video templates.
                </div>

                <div className="space-y-4 border-t pt-6">
                  <div>
                    <h3 className="text-base font-medium text-foreground">
                      Background media
                    </h3>
                    <p className="text-sm text-muted-foreground mt-1">
                      Upload a hero image or a short video for the cinematic
                      video template.
                    </p>
                  </div>

                  <div className="border-2 border-dashed border-border rounded-lg p-4">
                    <Input
                      type="file"
                      accept="image/*,video/mp4,video/webm,video/ogg"
                      onChange={handleBackgroundMediaUpload}
                      className="max-w-md mx-auto"
                    />
                  </div>

                  {data.backgroundImage && (
                    <div className="flex justify-center">
                      {data.backgroundImage.match(/\.(mp4|webm|ogg)(\?|$)/i) ? (
                        <video
                          src={data.backgroundImage}
                          controls
                          className="w-full max-w-xl h-56 object-cover rounded-lg border border-border"
                        />
                      ) : (
                        <img
                          src={data.backgroundImage}
                          alt="Background preview"
                          className="w-full max-w-xl h-56 object-cover rounded-lg border border-border"
                        />
                      )}
                    </div>
                  )}

                  {data.backgroundImage && (
                    <Button
                      variant="outline"
                      className="border-destructive text-destructive hover:bg-destructive hover:text-destructive-foreground"
                      onClick={async () => {
                        if (data.backgroundImage) {
                          await deleteWeddingImage(data.backgroundImage);
                        }
                        setData({ ...data, backgroundImage: "" });
                        toast.success("Background media removed");
                      }}>
                      Remove background media
                    </Button>
                  )}
                </div>

                <div className="space-y-4 border-t pt-6">
                  <div>
                    <h3 className="text-base font-medium text-foreground">
                      Custom Fonts
                    </h3>
                    <p className="text-sm text-muted-foreground mt-1">
                      Use Google font names such as Cormorant Garamond, Playfair
                      Display, Libre Baskerville, Montserrat, or Lato. For Khmer
                      couple names, try <strong>Moul</strong> in the “Couple
                      names” field — keep the Body font a normal font so small
                      labels stay readable.
                    </p>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="headingFont">Heading font</Label>
                      <Input
                        id="headingFont"
                        value={data.headingFont || "Cormorant Garamond"}
                        onChange={(e) =>
                          setData({ ...data, headingFont: e.target.value })
                        }
                        placeholder="Cormorant Garamond"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="bodyFont">Body font</Label>
                      <Input
                        id="bodyFont"
                        value={data.bodyFont || "Lato"}
                        onChange={(e) =>
                          setData({ ...data, bodyFont: e.target.value })
                        }
                        placeholder="Lato"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="nameFont">Couple names font</Label>
                      <Input
                        id="nameFont"
                        value={data.nameFont}
                        onChange={(e) =>
                          setData({ ...data, nameFont: e.target.value })
                        }
                        placeholder="e.g. Moul (leave empty for the elegant script)"
                      />
                      <p className="text-xs text-muted-foreground">
                        Controls the big couple names on the hero and Couple
                        section.
                      </p>
                    </div>
                  </div>
                  <div className="space-y-3">
                    <div>
                      <Label>Text colors</Label>
                      <p className="text-xs text-muted-foreground mt-1">
                        Pick colors for the text on your invitation. Leave a
                        color on “Theme default” to keep the template's own.
                      </p>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      {(
                        [
                          ["body", "Body text"],
                          ["heading", "Headings"],
                          ["names", "Couple names"],
                          ["border", "Card border"],
                        ] as const
                      ).map(([key, label]) => {
                        const value = data.textColors?.[key] ?? "";
                        return (
                          <div key={key} className="space-y-2">
                            <Label htmlFor={`color-${key}`}>{label}</Label>
                            <div className="flex items-center gap-2">
                              <input
                                id={`color-${key}`}
                                type="color"
                                value={value || "#3a2a33"}
                                onChange={(e) =>
                                  setData({
                                    ...data,
                                    textColors: {
                                      ...data.textColors,
                                      [key]: e.target.value,
                                    },
                                  })
                                }
                                className="h-10 w-12 cursor-pointer rounded border border-border bg-transparent p-1"
                              />
                              <span className="text-sm text-muted-foreground flex-1">
                                {value ? value.toUpperCase() : "Theme default"}
                              </span>
                              {value && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    setData({
                                      ...data,
                                      textColors: {
                                        ...data.textColors,
                                        [key]: "",
                                      },
                                    })
                                  }>
                                  Reset
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-3 rounded-lg border border-dashed border-border p-4">
                    <div>
                      <Label>Upload your own font</Label>
                      <p className="text-xs text-muted-foreground mt-1">
                        Fonts installed only on your computer (for example
                        “AKbalthom Kbach Regular”) will not show on guests'
                        phones. Upload the font file here, then type its exact
                        name in a font field above.
                      </p>
                    </div>
                    <Input
                      type="file"
                      accept=".ttf,.otf,.woff,.woff2"
                      onChange={handleFontUpload}
                      className="max-w-xs"
                    />
                    {(data.customFonts ?? []).length > 0 && (
                      <ul className="space-y-2">
                        {data.customFonts.map((f) => (
                          <li
                            key={f.family}
                            className="flex items-center justify-between gap-3 rounded-md bg-muted/50 px-3 py-2 text-sm">
                            <span className="truncate">
                              <strong>{f.family}</strong>
                            </span>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={async () => {
                                await deleteWeddingImage(f.url);
                                setData((prev) => ({
                                  ...prev,
                                  customFonts: prev.customFonts.filter(
                                    (x) => x.family !== f.family,
                                  ),
                                }));
                              }}>
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                <div className="p-4 bg-muted/50 rounded-lg">
                  <p className="text-sm text-muted-foreground">
                    <strong>Tip:</strong> Preview your invitation to see how the
                    theme looks. Click the "Preview" button in the header to
                    open a new tab with your invitation.
                  </p>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Animations Tab */}
          <TabsContent value="animations">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">Animations</CardTitle>
                <CardDescription>
                  Control the motion and effects shown on your wedding
                  invitation page
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex items-center justify-between p-4 border rounded-lg bg-muted/30">
                  <div>
                    <Label className="text-base">Enable animations</Label>
                    <p className="text-sm text-muted-foreground">
                      Master switch — turn off all motion for a static
                      invitation
                    </p>
                  </div>
                  <Switch
                    checked={data.animations.enabled}
                    onCheckedChange={(v) =>
                      setData({
                        ...data,
                        animations: { ...data.animations, enabled: v },
                      })
                    }
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex items-center justify-between p-4 border rounded-lg">
                    <div>
                      <Label>Floating petals</Label>
                      <p className="text-xs text-muted-foreground">
                        Rose petals drifting down
                      </p>
                    </div>
                    <Switch
                      disabled={!data.animations.enabled}
                      checked={data.animations.floatingPetals}
                      onCheckedChange={(v) =>
                        setData({
                          ...data,
                          animations: { ...data.animations, floatingPetals: v },
                        })
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between p-4 border rounded-lg">
                    <div>
                      <Label>Heartbeat</Label>
                      <p className="text-xs text-muted-foreground">
                        Pulsing heart between names
                      </p>
                    </div>
                    <Switch
                      disabled={!data.animations.enabled}
                      checked={data.animations.heartbeat}
                      onCheckedChange={(v) =>
                        setData({
                          ...data,
                          animations: { ...data.animations, heartbeat: v },
                        })
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between p-4 border rounded-lg">
                    <div>
                      <Label>Fade-in reveals</Label>
                      <p className="text-xs text-muted-foreground">
                        Content fades up as it appears
                      </p>
                    </div>
                    <Switch
                      disabled={!data.animations.enabled}
                      checked={data.animations.fadeInOnScroll}
                      onCheckedChange={(v) =>
                        setData({
                          ...data,
                          animations: { ...data.animations, fadeInOnScroll: v },
                        })
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between p-4 border rounded-lg">
                    <div>
                      <Label>Photo hover zoom</Label>
                      <p className="text-xs text-muted-foreground">
                        Gallery photos zoom on hover
                      </p>
                    </div>
                    <Switch
                      disabled={!data.animations.enabled}
                      checked={data.animations.photoHoverZoom}
                      onCheckedChange={(v) =>
                        setData({
                          ...data,
                          animations: { ...data.animations, photoHoverZoom: v },
                        })
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between p-4 border rounded-lg">
                    <div>
                      <Label>Scroll indicator</Label>
                      <p className="text-xs text-muted-foreground">
                        Floating hint at bottom of hero
                      </p>
                    </div>
                    <Switch
                      disabled={!data.animations.enabled}
                      checked={data.animations.heroFloatIndicator}
                      onCheckedChange={(v) =>
                        setData({
                          ...data,
                          animations: {
                            ...data.animations,
                            heroFloatIndicator: v,
                          },
                        })
                      }
                    />
                  </div>
                </div>

                <div className="p-4 border rounded-lg space-y-3">
                  <Label>Animation speed</Label>
                  <div className="flex gap-2">
                    {(["slow", "normal", "fast"] as const).map((s) => (
                      <Button
                        key={s}
                        type="button"
                        variant={
                          data.animations.speed === s ? "default" : "outline"
                        }
                        size="sm"
                        disabled={!data.animations.enabled}
                        onClick={() =>
                          setData({
                            ...data,
                            animations: { ...data.animations, speed: s },
                          })
                        }
                        className="capitalize">
                        {s}
                      </Button>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Couple Info Tab */}

          <TabsContent value="couple">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">Couple Information</CardTitle>
                <CardDescription>
                  Enter the names of the couple and their families
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Wedding monogram / crest */}
                <div className="space-y-3 border-b pb-6">
                  <div>
                    <h3 className="text-base font-medium text-foreground">
                      Wedding Monogram / Logo
                    </h3>
                    <p className="text-sm text-muted-foreground mt-1">
                      Optional. Shown centered at the top of the invitation. A
                      transparent PNG works best.
                    </p>
                  </div>
                  <div className="border-2 border-dashed border-border rounded-lg p-4 text-center">
                    <Input
                      type="file"
                      accept="image/*"
                      onChange={handleMonogramUpload}
                      className="max-w-xs mx-auto"
                    />
                  </div>
                  {data.monogramImage && (
                    <div className="flex flex-col items-center gap-3">
                      <img
                        src={data.monogramImage}
                        alt="Monogram preview"
                        className="w-40 h-40 object-contain rounded-lg border border-border bg-muted/30"
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        className="border-destructive text-destructive hover:bg-destructive hover:text-destructive-foreground"
                        onClick={async () => {
                          if (data.monogramImage) {
                            await deleteWeddingImage(data.monogramImage);
                          }
                          setData({ ...data, monogramImage: "" });
                          toast.success("Monogram removed");
                        }}>
                        <Trash2 className="w-4 h-4 mr-2" />
                        Remove monogram
                      </Button>
                    </div>
                  )}
                </div>

                <div className="grid sm:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label htmlFor="groomName">Groom's Full Name</Label>
                    <Input
                      id="groomName"
                      value={data.groomName}
                      onChange={(e) =>
                        setData({ ...data, groomName: e.target.value })
                      }
                      placeholder="Enter groom's name"
                    />
                    <Label htmlFor="groomNameKh" className="mt-2">
                      Groom's Full Name (Khmer)
                    </Label>
                    <Input
                      id="groomNameKh"
                      value={data.groomNameKh ?? ""}
                      onChange={(e) =>
                        setData({ ...data, groomNameKh: e.target.value })
                      }
                      placeholder="បញ្ចូលឈ្មោះកូនប្រុស"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="brideName">Bride's Full Name</Label>
                    <Input
                      id="brideName"
                      value={data.brideName}
                      onChange={(e) =>
                        setData({ ...data, brideName: e.target.value })
                      }
                      placeholder="Enter bride's name"
                    />
                    <Label htmlFor="brideNameKh" className="mt-2">
                      Bride's Full Name (Khmer)
                    </Label>
                    <Input
                      id="brideNameKh"
                      value={data.brideNameKh ?? ""}
                      onChange={(e) =>
                        setData({ ...data, brideNameKh: e.target.value })
                      }
                      placeholder="បញ្ចូលឈ្មោះកូនស្រី"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="groomParents">Groom's Parents</Label>
                    <Input
                      id="groomParents"
                      value={data.groomParents}
                      onChange={(e) =>
                        setData({ ...data, groomParents: e.target.value })
                      }
                      placeholder="Mr. & Mrs. Family Name"
                    />
                    <Label htmlFor="groomParentsKh" className="mt-2">
                      Groom's Parents (Khmer)
                    </Label>
                    <Input
                      id="groomParentsKh"
                      value={data.groomParentsKh ?? ""}
                      onChange={(e) =>
                        setData({ ...data, groomParentsKh: e.target.value })
                      }
                      placeholder="បញ្ចូលឈ្មោះឪពុកម្ដាយ"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="brideParents">Bride's Parents</Label>
                    <Input
                      id="brideParents"
                      value={data.brideParents}
                      onChange={(e) =>
                        setData({ ...data, brideParents: e.target.value })
                      }
                      placeholder="Mr. & Mrs. Family Name"
                    />
                    <Label htmlFor="brideParentsKh" className="mt-2">
                      Bride's Parents (Khmer)
                    </Label>
                    <Input
                      id="brideParentsKh"
                      value={data.brideParentsKh ?? ""}
                      onChange={(e) =>
                        setData({ ...data, brideParentsKh: e.target.value })
                      }
                      placeholder="បញ្ចូលឈ្មោះឪពុកម្ដាយ"
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Our Story Tab */}
          <TabsContent value="story">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">Our Love Story</CardTitle>
                <CardDescription>
                  A short story shown as its own section on the invitation
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex items-center space-x-3">
                  <Switch
                    id="storyEnabled"
                    checked={data.story.enabled}
                    onCheckedChange={(checked) =>
                      setData({
                        ...data,
                        story: { ...data.story, enabled: checked },
                      })
                    }
                  />
                  <Label htmlFor="storyEnabled">Show the "Our Story" section</Label>
                </div>

                {data.story.enabled && (
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="storyTitle">Section title</Label>
                      <Input
                        id="storyTitle"
                        value={data.story.title}
                        onChange={(e) =>
                          setData({
                            ...data,
                            story: { ...data.story, title: e.target.value },
                          })
                        }
                        placeholder="Our Love Story"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="storyText">Story</Label>
                      <Textarea
                        id="storyText"
                        rows={6}
                        value={data.story.text}
                        onChange={(e) =>
                          setData({
                            ...data,
                            story: { ...data.story, text: e.target.value },
                          })
                        }
                        placeholder="How you met, your journey together..."
                      />
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Schedule Tab */}
          <TabsContent value="schedule">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">
                  Wedding Day Schedule
                </CardTitle>
                <CardDescription>
                  A timeline of the day's events shown on the invitation
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex items-center space-x-3">
                  <Switch
                    id="scheduleEnabled"
                    checked={data.schedule.enabled}
                    onCheckedChange={(checked) =>
                      setData({
                        ...data,
                        schedule: { ...data.schedule, enabled: checked },
                      })
                    }
                  />
                  <Label htmlFor="scheduleEnabled">
                    Show the schedule section
                  </Label>
                </div>

                {data.schedule.enabled && (
                  <div className="space-y-6">
                    <div className="space-y-2">
                      <Label htmlFor="scheduleTitle">Section title</Label>
                      <Input
                        id="scheduleTitle"
                        value={data.schedule.title}
                        onChange={(e) =>
                          setData({
                            ...data,
                            schedule: {
                              ...data.schedule,
                              title: e.target.value,
                            },
                          })
                        }
                        placeholder="Wedding Day Schedule"
                      />
                      <Label htmlFor="scheduleTitleKh" className="mt-2">
                        Section title (Khmer)
                      </Label>
                      <Input
                        id="scheduleTitleKh"
                        value={data.schedule.titleKh ?? ""}
                        onChange={(e) =>
                          setData({
                            ...data,
                            schedule: {
                              ...data.schedule,
                              titleKh: e.target.value,
                            },
                          })
                        }
                        placeholder="កម្មវិធីថ្ងៃមង្គលការ"
                      />
                    </div>

                    <div className="space-y-4">
                      {data.schedule.items.length === 0 ? (
                        <p className="text-center text-muted-foreground py-6">
                          No events yet. Add your first one below.
                        </p>
                      ) : (
                        data.schedule.items.map((item, index) => (
                          <div
                            key={item.id}
                            className="p-4 bg-muted/50 rounded-lg space-y-3">
                            <div className="flex gap-3">
                              <div className="w-28 shrink-0 space-y-1">
                                <Label className="text-xs">Time</Label>
                                <Input
                                  type="time"
                                  value={item.time}
                                  onChange={(e) =>
                                    updateScheduleItem(
                                      index,
                                      "time",
                                      e.target.value,
                                    )
                                  }
                                />
                              </div>
                              <div className="flex-1 space-y-1">
                                <Label className="text-xs">Title</Label>
                                <Input
                                  value={item.title}
                                  onChange={(e) =>
                                    updateScheduleItem(
                                      index,
                                      "title",
                                      e.target.value,
                                    )
                                  }
                                  placeholder="e.g. Reception Dinner"
                                />
                                <Input
                                  value={item.titleKh ?? ""}
                                  onChange={(e) =>
                                    updateScheduleItem(
                                      index,
                                      "titleKh",
                                      e.target.value,
                                    )
                                  }
                                  placeholder="ចំណងជើង (ភាសាខ្មែរ)"
                                />
                              </div>
                              <Button
                                variant="destructive"
                                size="sm"
                                className="mt-6"
                                onClick={() => removeScheduleItem(index)}>
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">Icon</Label>
                              <select
                                value={item.icon ?? ""}
                                onChange={(e) =>
                                  updateScheduleItem(index, "icon", e.target.value)
                                }
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                                <option value="">Auto (match title)</option>
                                {Object.entries(SCHEDULE_ICONS).map(([key, { label }]) => (
                                  <option key={key} value={key}>
                                    {label}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">Description</Label>
                              <Input
                                value={item.description}
                                onChange={(e) =>
                                  updateScheduleItem(
                                    index,
                                    "description",
                                    e.target.value,
                                  )
                                }
                                placeholder="Short details (optional)"
                              />
                              <Input
                                value={item.descriptionKh ?? ""}
                                onChange={(e) =>
                                  updateScheduleItem(
                                    index,
                                    "descriptionKh",
                                    e.target.value,
                                  )
                                }
                                placeholder="ការពិពណ៌នា (ភាសាខ្មែរ)"
                              />
                            </div>
                          </div>
                        ))
                      )}

                      <Button
                        variant="outline"
                        onClick={addScheduleItem}
                        className="w-full">
                        <Plus className="w-4 h-4 mr-2" />
                        Add event
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Invitation Message Tab */}
          <TabsContent value="invitation">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">Invitation Message</CardTitle>
                <CardDescription>
                  Formal wording and the full date line, shown inside The Couple section (e.g. Khmer lunar date)
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex items-center space-x-3">
                  <Switch
                    id="invitationEnabled"
                    checked={data.invitationMessage.enabled}
                    onCheckedChange={(checked) =>
                      setData({
                        ...data,
                        invitationMessage: { ...data.invitationMessage, enabled: checked },
                      })
                    }
                  />
                  <Label htmlFor="invitationEnabled">Show the invitation message</Label>
                </div>

                {data.invitationMessage.enabled && (
                  <div className="space-y-5">
                    {(
                      [
                        ["title", "titleKh", "Title", false],
                        ["body", "bodyKh", "Message", true],
                        ["dateLine", "dateLineKh", "Date line", true],
                      ] as const
                    ).map(([en, kh, label, multi]) => {
                      const Field = multi ? Textarea : Input;
                      const set = (key: typeof en | typeof kh, value: string) =>
                        setData({
                          ...data,
                          invitationMessage: { ...data.invitationMessage, [key]: value },
                        });
                      return (
                        <div key={en} className="space-y-2">
                          <Label>{label} (English)</Label>
                          <Field
                            value={data.invitationMessage[en] ?? ""}
                            onChange={(e) => set(en, e.target.value)}
                          />
                          <Label>{label} (ភាសាខ្មែរ)</Label>
                          <Field
                            value={data.invitationMessage[kh] ?? ""}
                            onChange={(e) => set(kh, e.target.value)}
                            placeholder="ភាសាខ្មែរ"
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
          {/* Date Tab */}
          <TabsContent value="date">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">
                  Wedding Date & Time
                </CardTitle>
                <CardDescription>
                  Set your wedding date and countdown preferences
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="grid sm:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label htmlFor="weddingDate">Wedding Date</Label>
                    <Input
                      id="weddingDate"
                      type="date"
                      value={data.weddingDate}
                      onChange={(e) =>
                        setData({ ...data, weddingDate: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="weddingTime">Wedding Time</Label>
                    <Input
                      id="weddingTime"
                      type="time"
                      value={data.weddingTime}
                      onChange={(e) =>
                        setData({ ...data, weddingTime: e.target.value })
                      }
                    />
                  </div>
                </div>
                <div className="flex items-center space-x-3">
                  <Switch
                    id="showCountdown"
                    checked={data.showCountdown}
                    onCheckedChange={(checked) =>
                      setData({ ...data, showCountdown: checked })
                    }
                  />
                  <Label htmlFor="showCountdown">Show countdown timer</Label>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Location Tab */}
          <TabsContent value="location">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">Event Location</CardTitle>
                <CardDescription>
                  Set your wedding venue details with Google Maps
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-2">
                  <Label htmlFor="eventTitle">Event Title</Label>
                  <Input
                    id="eventTitle"
                    value={data.eventTitle}
                    onChange={(e) =>
                      setData({ ...data, eventTitle: e.target.value })
                    }
                    placeholder="Wedding Ceremony & Reception"
                  />
                  <Label htmlFor="eventTitleKh" className="mt-2">
                    Event Title (Khmer)
                  </Label>
                  <Input
                    id="eventTitleKh"
                    value={data.eventTitleKh ?? ""}
                    onChange={(e) =>
                      setData({ ...data, eventTitleKh: e.target.value })
                    }
                    placeholder="ពិធីមង្គលការ និង ពិធីជប់លៀង"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="eventAddress">Event Address</Label>
                  <Textarea
                    id="eventAddress"
                    value={data.eventAddress}
                    onChange={(e) =>
                      setData({ ...data, eventAddress: e.target.value })
                    }
                    placeholder="Enter the full venue address"
                    rows={3}
                  />
                  <Label htmlFor="eventAddressKh" className="mt-2">
                    Event Address (Khmer)
                  </Label>
                  <Textarea
                    id="eventAddressKh"
                    value={data.eventAddressKh ?? ""}
                    onChange={(e) =>
                      setData({ ...data, eventAddressKh: e.target.value })
                    }
                    placeholder="បញ្ចូលអាសយដ្ឋានជាភាសាខ្មែរ"
                    rows={3}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="eventMapUrl">Google Maps URL</Label>
                  <Input
                    id="eventMapUrl"
                    value={data.eventMapUrl}
                    onChange={(e) =>
                      setData({ ...data, eventMapUrl: e.target.value })
                    }
                    placeholder="https://maps.google.com/..."
                  />
                  <p className="text-xs text-muted-foreground">
                    Paste a Google Maps link to your venue. This will be used to
                    embed the map and provide directions.
                  </p>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Photos Tab */}
          <TabsContent value="photos">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">Photo Gallery</CardTitle>
                <CardDescription>
                  Upload photos for your wedding gallery
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4">
                  <div className="min-w-0 flex-1">
                    <Label className="text-base">Optimise photos</Label>
                    <p className="text-sm text-muted-foreground mt-1">
                      Big camera photos make the invitation slow and slightly blurry for guests.
                      This makes smaller, sharper copies and uses them instead. Your originals stay
                      stored. Press Save afterwards.
                    </p>
                  </div>
                  <Button type="button" variant="outline" disabled={optimizing} onClick={handleOptimizePhotos}>
                    {optimizing ? `Optimising… ${optimizeProgress}` : "Optimise photos"}
                  </Button>
                </div>
                <div className="space-y-3">
                  <div>
                    <Label>Gallery layout</Label>
                    <p className="text-xs text-muted-foreground mt-1">
                      Choose how guests see your photos. “Template default”
                      keeps the gallery that comes with your template.
                    </p>
                  </div>
                  <GalleryLayoutSelector
                    value={data.galleryLayout ?? "default"}
                    onChange={(galleryLayout) =>
                      setData({ ...data, galleryLayout })
                    }
                    photos={data.photos}
                  />
                </div>

                <div className="border-2 border-dashed border-border rounded-lg p-8 text-center">
                  <Camera className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
                  <p className="text-muted-foreground mb-4">
                    Drag and drop photos here, or click to browse
                  </p>
                  <Input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handlePhotoUpload}
                    className="max-w-xs mx-auto"
                  />
                </div>

                {data.photos.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
                    {data.photos.map((photo, index) => (
                      <div key={index} className="relative group aspect-square">
                        <img
                          src={photo}
                          alt={`Wedding photo ${index + 1}`}
                          className="w-full h-full object-cover rounded-lg"
                        />
                        <Button
                          variant="destructive"
                          size="sm"
                          className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity"
                          onClick={() => removePhoto(index)}>
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Gift Tab */}
          <TabsContent value="gift">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">
                  Wedding Gift (KHQR)
                </CardTitle>
                <CardDescription>
                  Configure your KHQR code for digital gifts
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex items-center space-x-3">
                  <Switch
                    id="giftEnabled"
                    checked={data.giftEnabled}
                    onCheckedChange={(checked) =>
                      setData({ ...data, giftEnabled: checked })
                    }
                  />
                  <Label htmlFor="giftEnabled">Enable gift section</Label>
                </div>

                {data.giftEnabled && (
                  <div className="space-y-4">
                    <ImageCropDialog
                      src={khqrCrop?.src ?? null}
                      fileName={khqrCrop?.name}
                      fileType={khqrCrop?.type}
                      title="Crop KHQR image"
                      defaultAspect={1}
                      onCancel={closeKhqrCrop}
                      onConfirm={saveKhqrFile}
                      onUseOriginal={
                        khqrCrop?.file
                          ? () => saveKhqrFile(khqrCrop.file as File)
                          : undefined
                      }
                    />

                    <div className="border-2 border-dashed border-border rounded-lg p-8 text-center">
                      <Gift className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
                      <p className="text-muted-foreground mb-4">
                        Upload your KHQR code image
                      </p>
                      <Input
                        type="file"
                        accept="image/*"
                        onChange={handleKHQRUpload}
                        className="max-w-xs mx-auto"
                      />
                    </div>

                    {data.khqrImage && (
                      <div className="flex justify-center">
                        <div className="relative">
                          <img
                            src={data.khqrImage}
                            alt="KHQR Code"
                            className="w-48 h-48 object-contain rounded-lg border border-border"
                          />
                          <Button
                            variant="destructive"
                            size="sm"
                            className="absolute -top-2 -right-2"
                            onClick={async () => {
                              if (data.khqrImage) {
                                await deleteWeddingImage(data.khqrImage);
                              }
                              setData({ ...data, khqrImage: "" });
                            }}>
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                        <div className="flex justify-center">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setKhqrCrop({
                                src: data.khqrImage,
                                name: "khqr.png",
                                type: "image/png",
                                file: null,
                              })
                            }>
                            <Crop className="w-4 h-4 mr-2" />
                            Crop current image
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Social Links Tab */}
          <TabsContent value="social">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">
                  Social & Contact Links
                </CardTitle>
                <CardDescription>
                  Add your social media links for the footer
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="grid sm:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label htmlFor="telegram">Telegram</Label>
                    <Input
                      id="telegram"
                      value={data.socialLinks.telegram}
                      onChange={(e) =>
                        setData({
                          ...data,
                          socialLinks: {
                            ...data.socialLinks,
                            telegram: e.target.value,
                          },
                        })
                      }
                      placeholder="@username or https://t.me/username"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="facebook">Facebook</Label>
                    <Input
                      id="facebook"
                      value={data.socialLinks.facebook}
                      onChange={(e) =>
                        setData({
                          ...data,
                          socialLinks: {
                            ...data.socialLinks,
                            facebook: e.target.value,
                          },
                        })
                      }
                      placeholder="username or full URL"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="instagram">Instagram</Label>
                    <Input
                      id="instagram"
                      value={data.socialLinks.instagram}
                      onChange={(e) =>
                        setData({
                          ...data,
                          socialLinks: {
                            ...data.socialLinks,
                            instagram: e.target.value,
                          },
                        })
                      }
                      placeholder="@username or full URL"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="whatsapp">WhatsApp</Label>
                    <Input
                      id="whatsapp"
                      value={data.socialLinks.whatsapp}
                      onChange={(e) =>
                        setData({
                          ...data,
                          socialLinks: {
                            ...data.socialLinks,
                            whatsapp: e.target.value,
                          },
                        })
                      }
                      placeholder="Phone number (e.g., +855123456789)"
                    />
                  </div>
                </div>
                <p className="text-sm text-muted-foreground">
                  These links will appear in the footer of your wedding
                  invitation, allowing guests to contact you easily.
                </p>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Telegram Bot Tab */}
          <TabsContent value="telegram">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">Telegram RSVP Bot</CardTitle>
                <CardDescription>
                  Receive RSVP notifications directly to your Telegram
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex items-center space-x-3">
                  <Switch
                    id="telegramEnabled"
                    checked={data.telegramConfig.enabled}
                    onCheckedChange={(checked) =>
                      setData({
                        ...data,
                        telegramConfig: {
                          ...data.telegramConfig,
                          enabled: checked,
                        },
                      })
                    }
                  />
                  <Label htmlFor="telegramEnabled">
                    Enable Telegram notifications
                  </Label>
                </div>

                {data.telegramConfig.enabled && (
                  <div className="space-y-4">
                    <div className="p-4 bg-muted/50 rounded-lg space-y-3">
                      <h4 className="font-medium text-sm">How to set up:</h4>
                      <ol className="text-sm text-muted-foreground list-decimal list-inside space-y-1">
                        <li>
                          Message{" "}
                          <a
                            href="https://t.me/BotFather"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-primary hover:underline">
                            @BotFather
                          </a>{" "}
                          on Telegram to create a new bot
                        </li>
                        <li>Copy the bot token provided</li>
                        <li>
                          Start a chat with your new bot and send any message
                        </li>
                        <li>
                          Get your chat ID from{" "}
                          <a
                            href="https://t.me/userinfobot"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-primary hover:underline">
                            @userinfobot
                          </a>
                        </li>
                      </ol>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="botToken">Bot Token</Label>
                      <Input
                        id="botToken"
                        type="password"
                        value={data.telegramConfig.botToken}
                        onChange={(e) =>
                          setData({
                            ...data,
                            telegramConfig: {
                              ...data.telegramConfig,
                              botToken: e.target.value,
                            },
                          })
                        }
                        placeholder="123456789:ABCdefGHIjklMNOpqrsTUVwxyz"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="chatId">Chat ID</Label>
                      <Input
                        id="chatId"
                        value={data.telegramConfig.chatId}
                        onChange={(e) =>
                          setData({
                            ...data,
                            telegramConfig: {
                              ...data.telegramConfig,
                              chatId: e.target.value,
                            },
                          })
                        }
                        placeholder="123456789"
                      />
                    </div>

                    <Button onClick={testTelegramBot} variant="outline">
                      <Bot className="w-4 h-4 mr-2" />
                      Send Test Message
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Users Tab (admins only) */}
          {isAdmin && (
            <TabsContent value="users">
              <Card>
                <CardHeader>
                  <CardTitle className="font-serif">Users</CardTitle>
                  <CardDescription>
                    Approve or reject new accounts. Only approved accounts can create an invitation.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {approvals.length === 0 ? (
                    <p className="text-center text-muted-foreground py-8">No accounts yet.</p>
                  ) : (
                    approvals.map((a) => (
                      <div
                        key={a.userId}
                        className="flex flex-col gap-3 p-4 bg-muted/50 rounded-lg sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <p className="font-medium text-foreground truncate">{a.email || a.userId}</p>
                          <p className="text-sm text-muted-foreground">
                            {{ pending: "Waiting for approval", approved: "Active", rejected: "Rejected", inactive: "Inactive" }[a.status]}
                            {" · "}
                            {new Date(a.createdAt).toLocaleDateString()}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {a.status !== "approved" && (
                            <Button size="sm" onClick={() => handleDecision(a, "approved")}>
                              <Check className="w-4 h-4 mr-1" />
                              {a.status === "inactive" ? "Reactivate" : "Approve"}
                            </Button>
                          )}
                          {a.status === "pending" && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleDecision(a, "rejected")}>
                              Reject
                            </Button>
                          )}
                          {a.status === "approved" && a.userId !== userId && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleDecision(a, "inactive")}>
                              Deactivate
                            </Button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          )}

          {/* RSVP Responses Tab */}
          <TabsContent value="responses">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">RSVP Responses</CardTitle>
                <CardDescription>
                  View guest responses and messages
                </CardDescription>
              </CardHeader>
              <CardContent>
                {data.rsvpResponses.length === 0 ? (
                  <p className="text-center text-muted-foreground py-8">
                    No responses yet. Responses will appear here when guests
                    RSVP.
                  </p>
                ) : (
                  <div className="space-y-4">
                    {data.rsvpResponses.map((response: RSVPResponse) => (
                      <div
                        key={response.id}
                        className="p-4 bg-muted/50 rounded-lg space-y-2">
                        <div className="flex items-center justify-between">
                          <p className="font-medium text-foreground">
                            {response.guestName}
                          </p>
                          <span
                            className={`text-sm px-2 py-1 rounded-full ${
                              response.attending
                                ? "bg-green-100 text-green-800"
                                : "bg-red-100 text-red-800"
                            }`}>
                            {response.attending ? "Attending" : "Not Attending"}
                          </span>
                        </div>
                        {response.message && (
                          <p className="text-sm text-muted-foreground italic">
                            "{response.message}"
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground">
                          {new Date(response.submittedAt).toLocaleDateString()}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
};

export default Admin;
