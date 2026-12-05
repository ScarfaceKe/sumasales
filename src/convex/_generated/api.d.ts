/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as adHashtags from "../adHashtags.js";
import type * as adManager from "../adManager.js";
import type * as adMediaPolicy from "../adMediaPolicy.js";
import type * as adRotationPolicy from "../adRotationPolicy.js";
import type * as adminAccounts from "../adminAccounts.js";
import type * as adminAuth from "../adminAuth.js";
import type * as adminScale from "../adminScale.js";
import type * as ai from "../ai.js";
import type * as aiBudget from "../aiBudget.js";
import type * as aiBudgetPolicy from "../aiBudgetPolicy.js";
import type * as aiUsage from "../aiUsage.js";
import type * as appRatings from "../appRatings.js";
import type * as auth from "../auth.js";
import type * as authDiag from "../authDiag.js";
import type * as authEmail from "../authEmail.js";
import type * as authKeys from "../authKeys.js";
import type * as authShield from "../authShield.js";
import type * as brand from "../brand.js";
import type * as captionLibrary from "../captionLibrary.js";
import type * as captionRotationPolicy from "../captionRotationPolicy.js";
import type * as catalogContext from "../catalogContext.js";
import type * as catalogSync from "../catalogSync.js";
import type * as clientErrorReports from "../clientErrorReports.js";
import type * as commentConversation from "../commentConversation.js";
import type * as commentReplyPolicy from "../commentReplyPolicy.js";
import type * as commentThreadOps from "../commentThreadOps.js";
import type * as competitorIntel from "../competitorIntel.js";
import type * as complianceKe from "../complianceKe.js";
import type * as consentPolicy from "../consentPolicy.js";
import type * as crons from "../crons.js";
import type * as customerFollowUp from "../customerFollowUp.js";
import type * as customerPayments from "../customerPayments.js";
import type * as dataDeletion from "../dataDeletion.js";
import type * as digestActivity from "../digestActivity.js";
import type * as digestDispatch from "../digestDispatch.js";
import type * as digestWindow from "../digestWindow.js";
import type * as distributorProducts from "../distributorProducts.js";
import type * as dosageCompliance from "../dosageCompliance.js";
import type * as edgeShield from "../edgeShield.js";
import type * as edgeShieldPolicy from "../edgeShieldPolicy.js";
import type * as emailTransport from "../emailTransport.js";
import type * as engineBrain from "../engineBrain.js";
import type * as escalations from "../escalations.js";
import type * as facebookActions from "../facebookActions.js";
import type * as facebookWebhookStore from "../facebookWebhookStore.js";
import type * as fbFollowUps from "../fbFollowUps.js";
import type * as followUpCopy from "../followUpCopy.js";
import type * as followUpIdentity from "../followUpIdentity.js";
import type * as followUps from "../followUps.js";
import type * as geminiCache from "../geminiCache.js";
import type * as geminiModels from "../geminiModels.js";
import type * as geoTargeting from "../geoTargeting.js";
import type * as growthDailyContent from "../growthDailyContent.js";
import type * as hashtagAnalytics from "../hashtagAnalytics.js";
import type * as hashtagRotationPolicy from "../hashtagRotationPolicy.js";
import type * as healthPolicy from "../healthPolicy.js";
import type * as holidayPolicy from "../holidayPolicy.js";
import type * as http from "../http.js";
import type * as igEngagement from "../igEngagement.js";
import type * as ingestMedia from "../ingestMedia.js";
import type * as innerCircle from "../innerCircle.js";
import type * as knowledgeBook from "../knowledgeBook.js";
import type * as knowledgeBookPolicy from "../knowledgeBookPolicy.js";
import type * as knowledgeBookStore from "../knowledgeBookStore.js";
import type * as leads from "../leads.js";
import type * as learnedAnswerPolicy from "../learnedAnswerPolicy.js";
import type * as learnedAnswers from "../learnedAnswers.js";
import type * as lifecycle from "../lifecycle.js";
import type * as likeLeads from "../likeLeads.js";
import type * as likeLeadsPolicy from "../likeLeadsPolicy.js";
import type * as likeLeadsStore from "../likeLeadsStore.js";
import type * as mainBookKnowledge from "../mainBookKnowledge.js";
import type * as mediaApi from "../mediaApi.js";
import type * as mediaIngestPolicy from "../mediaIngestPolicy.js";
import type * as medicalKnowledge from "../medicalKnowledge.js";
import type * as messengerBot from "../messengerBot.js";
import type * as miniAi from "../miniAi.js";
import type * as miniStore from "../miniStore.js";
import type * as nicheHashtagPolicy from "../nicheHashtagPolicy.js";
import type * as nicheTrends from "../nicheTrends.js";
import type * as nurturing from "../nurturing.js";
import type * as operatorDigest from "../operatorDigest.js";
import type * as ownership from "../ownership.js";
import type * as paperclipBridge from "../paperclipBridge.js";
import type * as paperclipPolicy from "../paperclipPolicy.js";
import type * as paperclipStore from "../paperclipStore.js";
import type * as paymentRecoveryPolicy from "../paymentRecoveryPolicy.js";
import type * as platformAnalyticsPolicy from "../platformAnalyticsPolicy.js";
import type * as platformSettings from "../platformSettings.js";
import type * as postCopyPolicy from "../postCopyPolicy.js";
import type * as postMetrics from "../postMetrics.js";
import type * as postMetricsPolicy from "../postMetricsPolicy.js";
import type * as postPlanner from "../postPlanner.js";
import type * as posterBridge from "../posterBridge.js";
import type * as posterBridgeHttp from "../posterBridgeHttp.js";
import type * as posterIngestPolicy from "../posterIngestPolicy.js";
import type * as postingTimePolicy from "../postingTimePolicy.js";
import type * as postingTimeStore from "../postingTimeStore.js";
import type * as posts from "../posts.js";
import type * as priceSync from "../priceSync.js";
import type * as productMedia from "../productMedia.js";
import type * as products from "../products.js";
import type * as profiles from "../profiles.js";
import type * as publicUrl from "../publicUrl.js";
import type * as purgeTestData from "../purgeTestData.js";
import type * as referralPolicy from "../referralPolicy.js";
import type * as regionalMarketing from "../regionalMarketing.js";
import type * as relevancePolicy from "../relevancePolicy.js";
import type * as retentionSweep from "../retentionSweep.js";
import type * as scientificAnalysis from "../scientificAnalysis.js";
import type * as seasonalCalendar from "../seasonalCalendar.js";
import type * as securityPolicy from "../securityPolicy.js";
import type * as sentimentAnalyzer from "../sentimentAnalyzer.js";
import type * as sessionManager from "../sessionManager.js";
import type * as silenceAudit from "../silenceAudit.js";
import type * as silencePolicy from "../silencePolicy.js";
import type * as slangHarvest from "../slangHarvest.js";
import type * as slangKenya from "../slangKenya.js";
import type * as smartRecommendations from "../smartRecommendations.js";
import type * as socialConnections from "../socialConnections.js";
import type * as socialStudio from "../socialStudio.js";
import type * as stockCheckIn from "../stockCheckIn.js";
import type * as stockSync from "../stockSync.js";
import type * as storeAI from "../storeAI.js";
import type * as storePricePolicy from "../storePricePolicy.js";
import type * as subscriptionGuardian from "../subscriptionGuardian.js";
import type * as subscriptions from "../subscriptions.js";
import type * as sumaGrowth from "../sumaGrowth.js";
import type * as sumaGrowthPolicy from "../sumaGrowthPolicy.js";
import type * as systemHealth from "../systemHealth.js";
import type * as systemHealthData from "../systemHealthData.js";
import type * as testimonials from "../testimonials.js";
import type * as tiktokActions from "../tiktokActions.js";
import type * as tiktokEngagement from "../tiktokEngagement.js";
import type * as trendFetch from "../trendFetch.js";
import type * as trendFetchPolicy from "../trendFetchPolicy.js";
import type * as trendIngest from "../trendIngest.js";
import type * as trendIngestPolicy from "../trendIngestPolicy.js";
import type * as trendTracker from "../trendTracker.js";
import type * as trialAbuse from "../trialAbuse.js";
import type * as trialReport from "../trialReport.js";
import type * as users from "../users.js";
import type * as verifiedKnowledge from "../verifiedKnowledge.js";
import type * as videoGallery from "../videoGallery.js";
import type * as waOutboxPolicy from "../waOutboxPolicy.js";
import type * as waRouter from "../waRouter.js";
import type * as welcomeAssetPolicy from "../welcomeAssetPolicy.js";
import type * as welcomePosts from "../welcomePosts.js";
import type * as zernioAccounts from "../zernioAccounts.js";
import type * as zernioAnalytics from "../zernioAnalytics.js";
import type * as zernioConnect from "../zernioConnect.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  adHashtags: typeof adHashtags;
  adManager: typeof adManager;
  adMediaPolicy: typeof adMediaPolicy;
  adRotationPolicy: typeof adRotationPolicy;
  adminAccounts: typeof adminAccounts;
  adminAuth: typeof adminAuth;
  adminScale: typeof adminScale;
  ai: typeof ai;
  aiBudget: typeof aiBudget;
  aiBudgetPolicy: typeof aiBudgetPolicy;
  aiUsage: typeof aiUsage;
  appRatings: typeof appRatings;
  auth: typeof auth;
  authDiag: typeof authDiag;
  authEmail: typeof authEmail;
  authKeys: typeof authKeys;
  authShield: typeof authShield;
  brand: typeof brand;
  captionLibrary: typeof captionLibrary;
  captionRotationPolicy: typeof captionRotationPolicy;
  catalogContext: typeof catalogContext;
  catalogSync: typeof catalogSync;
  clientErrorReports: typeof clientErrorReports;
  commentConversation: typeof commentConversation;
  commentReplyPolicy: typeof commentReplyPolicy;
  commentThreadOps: typeof commentThreadOps;
  competitorIntel: typeof competitorIntel;
  complianceKe: typeof complianceKe;
  consentPolicy: typeof consentPolicy;
  crons: typeof crons;
  customerFollowUp: typeof customerFollowUp;
  customerPayments: typeof customerPayments;
  dataDeletion: typeof dataDeletion;
  digestActivity: typeof digestActivity;
  digestDispatch: typeof digestDispatch;
  digestWindow: typeof digestWindow;
  distributorProducts: typeof distributorProducts;
  dosageCompliance: typeof dosageCompliance;
  edgeShield: typeof edgeShield;
  edgeShieldPolicy: typeof edgeShieldPolicy;
  emailTransport: typeof emailTransport;
  engineBrain: typeof engineBrain;
  escalations: typeof escalations;
  facebookActions: typeof facebookActions;
  facebookWebhookStore: typeof facebookWebhookStore;
  fbFollowUps: typeof fbFollowUps;
  followUpCopy: typeof followUpCopy;
  followUpIdentity: typeof followUpIdentity;
  followUps: typeof followUps;
  geminiCache: typeof geminiCache;
  geminiModels: typeof geminiModels;
  geoTargeting: typeof geoTargeting;
  growthDailyContent: typeof growthDailyContent;
  hashtagAnalytics: typeof hashtagAnalytics;
  hashtagRotationPolicy: typeof hashtagRotationPolicy;
  healthPolicy: typeof healthPolicy;
  holidayPolicy: typeof holidayPolicy;
  http: typeof http;
  igEngagement: typeof igEngagement;
  ingestMedia: typeof ingestMedia;
  innerCircle: typeof innerCircle;
  knowledgeBook: typeof knowledgeBook;
  knowledgeBookPolicy: typeof knowledgeBookPolicy;
  knowledgeBookStore: typeof knowledgeBookStore;
  leads: typeof leads;
  learnedAnswerPolicy: typeof learnedAnswerPolicy;
  learnedAnswers: typeof learnedAnswers;
  lifecycle: typeof lifecycle;
  likeLeads: typeof likeLeads;
  likeLeadsPolicy: typeof likeLeadsPolicy;
  likeLeadsStore: typeof likeLeadsStore;
  mainBookKnowledge: typeof mainBookKnowledge;
  mediaApi: typeof mediaApi;
  mediaIngestPolicy: typeof mediaIngestPolicy;
  medicalKnowledge: typeof medicalKnowledge;
  messengerBot: typeof messengerBot;
  miniAi: typeof miniAi;
  miniStore: typeof miniStore;
  nicheHashtagPolicy: typeof nicheHashtagPolicy;
  nicheTrends: typeof nicheTrends;
  nurturing: typeof nurturing;
  operatorDigest: typeof operatorDigest;
  ownership: typeof ownership;
  paperclipBridge: typeof paperclipBridge;
  paperclipPolicy: typeof paperclipPolicy;
  paperclipStore: typeof paperclipStore;
  paymentRecoveryPolicy: typeof paymentRecoveryPolicy;
  platformAnalyticsPolicy: typeof platformAnalyticsPolicy;
  platformSettings: typeof platformSettings;
  postCopyPolicy: typeof postCopyPolicy;
  postMetrics: typeof postMetrics;
  postMetricsPolicy: typeof postMetricsPolicy;
  postPlanner: typeof postPlanner;
  posterBridge: typeof posterBridge;
  posterBridgeHttp: typeof posterBridgeHttp;
  posterIngestPolicy: typeof posterIngestPolicy;
  postingTimePolicy: typeof postingTimePolicy;
  postingTimeStore: typeof postingTimeStore;
  posts: typeof posts;
  priceSync: typeof priceSync;
  productMedia: typeof productMedia;
  products: typeof products;
  profiles: typeof profiles;
  publicUrl: typeof publicUrl;
  purgeTestData: typeof purgeTestData;
  referralPolicy: typeof referralPolicy;
  regionalMarketing: typeof regionalMarketing;
  relevancePolicy: typeof relevancePolicy;
  retentionSweep: typeof retentionSweep;
  scientificAnalysis: typeof scientificAnalysis;
  seasonalCalendar: typeof seasonalCalendar;
  securityPolicy: typeof securityPolicy;
  sentimentAnalyzer: typeof sentimentAnalyzer;
  sessionManager: typeof sessionManager;
  silenceAudit: typeof silenceAudit;
  silencePolicy: typeof silencePolicy;
  slangHarvest: typeof slangHarvest;
  slangKenya: typeof slangKenya;
  smartRecommendations: typeof smartRecommendations;
  socialConnections: typeof socialConnections;
  socialStudio: typeof socialStudio;
  stockCheckIn: typeof stockCheckIn;
  stockSync: typeof stockSync;
  storeAI: typeof storeAI;
  storePricePolicy: typeof storePricePolicy;
  subscriptionGuardian: typeof subscriptionGuardian;
  subscriptions: typeof subscriptions;
  sumaGrowth: typeof sumaGrowth;
  sumaGrowthPolicy: typeof sumaGrowthPolicy;
  systemHealth: typeof systemHealth;
  systemHealthData: typeof systemHealthData;
  testimonials: typeof testimonials;
  tiktokActions: typeof tiktokActions;
  tiktokEngagement: typeof tiktokEngagement;
  trendFetch: typeof trendFetch;
  trendFetchPolicy: typeof trendFetchPolicy;
  trendIngest: typeof trendIngest;
  trendIngestPolicy: typeof trendIngestPolicy;
  trendTracker: typeof trendTracker;
  trialAbuse: typeof trialAbuse;
  trialReport: typeof trialReport;
  users: typeof users;
  verifiedKnowledge: typeof verifiedKnowledge;
  videoGallery: typeof videoGallery;
  waOutboxPolicy: typeof waOutboxPolicy;
  waRouter: typeof waRouter;
  welcomeAssetPolicy: typeof welcomeAssetPolicy;
  welcomePosts: typeof welcomePosts;
  zernioAccounts: typeof zernioAccounts;
  zernioAnalytics: typeof zernioAnalytics;
  zernioConnect: typeof zernioConnect;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
