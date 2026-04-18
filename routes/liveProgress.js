import express from "express";
import axios from "axios";
import { getClinicInfo } from "../data/db.js";

const router = express.Router();

const CLI_ID = "KztIYwHQCxGyt0juRbHwCw==";
const CLINIC_PAGE_URL = `https://wroom.vision.com.tw/MainPage/ClinicInfo.aspx?CliID=${encodeURIComponent(CLI_ID)}`;
const API_URL = "https://wroom.vision.com.tw/WServ/VWWL_Clinics.svc/GetWaitInfo";

// ===== cache =====
let waitCacheData = null;
let waitCacheTime = 0;
const WAIT_CACHE_DURATION = 30000; // 候診資料 30 秒

let tokenCache = null;
let tokenCacheTime = 0;
const TOKEN_CACHE_DURATION = 10 * 60 * 1000; // PortalID / Vcode 10 分鐘
// =================

function normalizeResponse(data) {
  if (!data || data.Code !== "0000" || !Array.isArray(data.Infos)) {
    throw new Error(`Invalid API response: ${JSON.stringify(data)}`);
  }

  return {
    success: true,
    updatedAt: new Date().toISOString(),
    message: data.Desc || "",
    data: data.Infos.map((item) => ({
      room: item.RVID1 ? `${item.RVID1} 診` : "",
      doctor: item.WDoct || "",
      period: item.WSect || "",
      orderNo: item.RTime || "",
      waiting: item.WRecs || "",
      updatedText: item.MTime || "",
      open: item.ROpen,
      date: item.RDate || "",
      roomName: item.RName || "",
    })),
  };
}

function extractValueByRegex(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1];
  }
  return null;
}

async function fetchPortalTokens() {
  const now = Date.now();

  if (tokenCache && now - tokenCacheTime < TOKEN_CACHE_DURATION) {
    return tokenCache;
  }

  const { data: html } = await axios.get(CLINIC_PAGE_URL, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36 Edg/146.0.0.0",
      Referer: "https://wroom.vision.com.tw/",
    },
    timeout: 15000,
    responseType: "text",
  });

  const portalId = extractValueByRegex(html, [
    /["']PortalID["']\s*:\s*["']([^"']+)["']/i,
    /["']PortalID["']\s*=\s*["']([^"']+)["']/i,
    /PortalID\s*:\s*["']([^"']+)["']/i,
    /PortalID\s*=\s*["']([^"']+)["']/i,
  ]);

  const vcode = extractValueByRegex(html, [
    /["']Vcode["']\s*:\s*["']([^"']+)["']/i,
    /["']Vcode["']\s*=\s*["']([^"']+)["']/i,
    /Vcode\s*:\s*["']([^"']+)["']/i,
    /Vcode\s*=\s*["']([^"']+)["']/i,
  ]);

  if (!portalId || !vcode) {
    tokenCache = null;
    tokenCacheTime = 0;
    throw new Error("Failed to extract PortalID or Vcode from clinic page");
  }

  tokenCache = { portalId, vcode };
  tokenCacheTime = now;

  return tokenCache;
}

async function fetchWaitInfo() {
  const { portalId, vcode } = await fetchPortalTokens();

  const requestBody = JSON.stringify({
    PortalID: portalId,
    Vcode: vcode,
    ReqFmt: "LIST",
  });

  const { data } = await axios.post(API_URL, requestBody, {
    headers: {
      Accept: "*/*",
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: CLINIC_PAGE_URL,
      Origin: "https://wroom.vision.com.tw",
      "X-Requested-With": "XMLHttpRequest",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36 Edg/146.0.0.0",
    },
    timeout: 15000,
  });

  return normalizeResponse(data);
}

router.get("/api/clinic/live-progress", async (req, res) => {
  try {
    const clinicInfo = await getClinicInfo();

    if (Number(clinicInfo?.show_live_progress ?? 1) !== 1) {
      return res.json({
        success: false,
        disabled: true,
        message: "目前看診進度已關閉",
        data: [],
      });
    }

    const now = Date.now();

    if (waitCacheData && now - waitCacheTime < WAIT_CACHE_DURATION) {
      return res.json(waitCacheData);
    }

    const response = await fetchWaitInfo();

    waitCacheData = response;
    waitCacheTime = now;

    return res.json(response);    
  } catch (err) {
    console.error(
      "live-progress api error:",
      err.response?.status,
      err.response?.data || err.message
    );

    // fallback：抓不到就回舊資料
    if (waitCacheData) {
      return res.json(waitCacheData);
    }

    return res.status(500).json({
      success: false,
      message: "無法取得目前候診資訊",
      data: [],
    });
  }
});

export default router;