import standardCategoriesJson from './standard-categories.json';
import { ClusterConfig, ClusterId, RssFeedConfig } from '../types';

export interface StandardCategoryEntry {
  name: string;
  en: string;
  keywords: string[];
  clusterId: ClusterId;
  clusterName: string;
}

/** 扁平化的 54 标准品类索引，便于校验与 Prompt 注入 */
export const ALL_STANDARD_CATEGORIES: StandardCategoryEntry[] =
  standardCategoriesJson.clusters.flatMap((cluster) =>
    cluster.categories.map((cat) => ({
      ...cat,
      clusterId: cluster.id as ClusterId,
      clusterName: cluster.name,
    }))
  );

export const STANDARD_CATEGORY_SET = new Set<string>(
  ALL_STANDARD_CATEGORIES.map((c) => c.name)
);

export function getCategoriesByCluster(clusterId: ClusterId): string[] {
  return ALL_STANDARD_CATEGORIES.filter((c) => c.clusterId === clusterId).map((c) => c.name);
}

/**
 * 综合商超 / 硬折扣巨头跨日监听 RSS 池：
 * 每天都随当日行业簇顺带扫描，保证 Walmart/Lidl/Aldi/Action/Costco/Target 等大买家重大动向当天捕获
 */
export const CROSS_RETAIL_RSS_FEEDS: RssFeedConfig[] = [
  {
    id: 'cross_modern_retail',
    name: 'Modern Retail',
    url: 'https://www.modernretail.co/feed/',
    regionHint: '北美',
  },
  {
    id: 'cross_retail_gazette',
    name: 'Retail Gazette',
    url: 'https://www.retailgazette.co.uk/feed/',
    regionHint: '欧洲',
  },
  {
    id: 'cross_grocery_gazette',
    name: 'Grocery Gazette',
    url: 'https://www.grocerygazette.co.uk/feed/',
    regionHint: '欧洲',
  },
  {
    id: 'cross_supply_chain_dive',
    name: 'Supply Chain Dive',
    url: 'https://www.supplychaindive.com/feeds/news/',
    regionHint: '全球',
  },
];

/** 综合商超头部大买家（跨日监听重点关注对象） */
export const CROSS_RETAIL_CORE_CHANNELS = [
  'Walmart',
  'Target',
  'Costco',
  'Lidl',
  'Aldi',
  'Action',
  'Dollarama',
  'Dollar General',
  'Dollar Tree',
  'B&M',
  'HEMA',
  'Biedronka',
  'Pepco',
  'Carrefour',
  'Tesco',
  'Mercadona',
];

/**
 * 7 大行业簇周轮换配置（周一~周日全覆盖 54 品类 + 各行业专业终端渠道）
 */
export const CLUSTER_CONFIGS: Record<ClusterId, ClusterConfig> = {
  electronics_mobility: {
    id: 'electronics_mobility',
    name: '电子家电与智能出行',
    dayOfWeek: 1, // 周一
    channels: [
      'Best Buy',
      'MediaMarkt',
      'Currys',
      'Coolblue',
      'Boulanger',
      'Unieuro',
      'Media Expert',
      'AutoZone',
      "O'Reilly Auto Parts",
      'Advance Auto Parts',
      'Halfords',
      'LKQ',
    ],
    rssFeeds: [
      {
        id: 'em_electrek',
        name: 'Electrek',
        url: 'https://electrek.co/feed/',
        regionHint: '北美',
      },
      {
        id: 'em_twice',
        name: 'TWICE (CE & Appliances)',
        url: 'https://www.twice.com/feed',
        regionHint: '北美',
      },
      {
        id: 'em_insideevs',
        name: 'InsideEVs',
        url: 'https://insideevs.com/rss/news/all/',
        regionHint: '全球',
      },
      {
        id: 'em_aftermarket_news',
        name: 'Aftermarket News',
        url: 'https://www.aftermarketnews.com/feed/',
        regionHint: '北美',
      },
    ],
    seedTopics: [
      'home appliances demand & private label',
      'EV charging & e-bike market Europe US',
      'auto aftermarket parts retail chain',
      'smart lighting LED commercial retrofit',
      'consumer electronics tariff & supply chain',
    ],
    searchRegions: ['us', 'de', 'gb', 'nl'],
    fallbackQueries: [
      '("Best Buy" OR "MediaMarkt" OR "Currys" OR "Coolblue") (appliances OR electronics OR sales OR expansion)',
      '("AutoZone" OR "O\'Reilly" OR "Halfords" OR "LKQ") (auto parts OR aftermarket OR supply chain)',
      '(home appliances OR smart lighting OR e-bike) (Europe OR US) (tariff OR import OR demand)',
    ],
  },

  hardware_machinery_building: {
    id: 'hardware_machinery_building',
    name: '五金工具与机械建材',
    dayOfWeek: 2, // 周二
    channels: [
      'Home Depot',
      "Lowe's",
      'Leroy Merlin',
      'Kingfisher',
      'B&Q',
      'OBI',
      'Bauhaus',
      'Hornbach',
      'Praxis',
      'Gamma',
      'Ace Hardware',
      'Menards',
      'Rexel',
      'Sonepar',
      'Würth',
      'Wesco',
      'Grainger',
      'Fastenal',
      'RS Group',
      'Ferguson',
    ],
    rssFeeds: [
      {
        id: 'hmb_manufacturing_dive',
        name: 'Manufacturing Dive',
        url: 'https://www.manufacturingdive.com/feeds/news/',
        regionHint: '北美',
      },
      {
        id: 'hmb_construction_dive',
        name: 'Construction Dive',
        url: 'https://www.constructiondive.com/feeds/news/',
        regionHint: '北美',
      },
      {
        id: 'hmb_utility_dive',
        name: 'Utility Dive',
        url: 'https://www.utilitydive.com/feeds/news/',
        regionHint: '北美',
      },
      {
        id: 'hmb_pv_magazine',
        name: 'PV Magazine',
        url: 'https://www.pv-magazine.com/feed/',
        regionHint: '全球',
      },
      {
        id: 'hmb_ted_magazine',
        name: 'TED Magazine (Electrical)',
        url: 'https://tedmag.com/feed/',
        regionHint: '北美',
      },
      {
        id: 'hmb_toolguyd',
        name: 'ToolGuyd (Tools & DIY)',
        url: 'https://toolguyd.com/feed/',
        regionHint: '北美',
      },
    ],
    seedTopics: [
      'DIY home improvement retail chain',
      'electrical distributor wholesale channel',
      'MRO industrial fasteners power tools',
      'solar energy storage & grid equipment',
      'building materials sanitary bathroom demand',
    ],
    searchRegions: ['us', 'de', 'fr', 'gb'],
    fallbackQueries: [
      '("Home Depot" OR "Lowe\'s" OR "Leroy Merlin" OR "Kingfisher" OR "OBI") (DIY OR hardware OR tools OR earnings)',
      '("Rexel" OR "Sonepar" OR "Wesco" OR "Würth" OR "Grainger" OR "Fastenal") (electrical OR industrial OR distribution)',
      '(power tools OR building materials OR energy storage) (Europe OR US) (tariff OR sourcing OR demand)',
    ],
  },

  daily_goods_tableware: {
    id: 'daily_goods_tableware',
    name: '日用百货与餐厨陶瓷',
    dayOfWeek: 3, // 周三
    channels: [
      'Walmart',
      'Target',
      'Costco',
      'Lidl',
      'Aldi',
      'Action',
      'Dollarama',
      'Dollar General',
      'Dollar Tree',
      'B&M',
      'HEMA',
      'Biedronka',
      'Pepco',
      'Flying Tiger Copenhagen',
      'Søstrene Grene',
      'Carrefour',
      'Tesco',
      'Mercadona',
      'Kmart Australia',
      'The Range',
      'Home Bargains',
    ],
    rssFeeds: [
      {
        id: 'dgt_grocery_dive',
        name: 'Grocery Dive',
        url: 'https://www.grocerydive.com/feeds/news/',
        regionHint: '北美',
      },
      {
        id: 'dgt_esm_magazine',
        name: 'ESM Magazine',
        url: 'https://www.esmmagazine.com/feed',
        regionHint: '欧洲',
      },
      {
        id: 'dgt_packaging_dive',
        name: 'Packaging Dive',
        url: 'https://www.packagingdive.com/feeds/news/',
        regionHint: '北美',
      },
    ],
    seedTopics: [
      'discount retailer store expansion Europe North America',
      'supermarket private label kitchenware household goods',
      'seasonal holiday decor party supplies retail',
      'ceramic cookware glassware retail sourcing',
    ],
    searchRegions: ['de', 'nl', 'gb', 'us', 'pl', 'ca'],
    fallbackQueries: [
      '("Action" OR "Lidl" OR "Aldi" OR "HEMA" OR "B&M" OR "Pepco") (stores OR expansion OR retail OR sales)',
      '("Dollarama" OR "Dollar General" OR "Dollar Tree" OR "Walmart" OR "Target") (household OR kitchenware OR private label)',
      '("Biedronka" OR "Mercadona" OR "Carrefour" OR "Tesco") (non-food OR household OR supply chain)',
    ],
  },

  furniture_garden_decor: {
    id: 'furniture_garden_decor',
    name: '家居家具与园林装饰',
    dayOfWeek: 4, // 周四
    channels: [
      'IKEA',
      'Wayfair',
      'JYSK',
      'Ashley Furniture',
      'Maisons du Monde',
      'Dunelm',
      'Williams-Sonoma',
      'HomeGoods',
      'Xenos',
      'Kwantum',
      'BUT',
      'Gifi',
      'Muy Mucho',
    ],
    rssFeeds: [
      {
        id: 'fgd_furniture_today',
        name: 'Furniture Today',
        url: 'https://www.furnituretoday.com/feed/',
        regionHint: '北美',
      },
      {
        id: 'fgd_home_accents_today',
        name: 'Home Accents Today',
        url: 'https://www.homeaccentstoday.com/feed/',
        regionHint: '北美',
      },
      {
        id: 'fgd_garden_center',
        name: 'Garden Center Magazine',
        url: 'https://www.gardencentermag.com/rss/',
        regionHint: '北美',
      },
    ],
    seedTopics: [
      'furniture retail sourcing & import tariff',
      'home decor candles rugs seasonal trends',
      'outdoor patio furniture & gardening tools retail',
      'European home furnishing chain expansion',
    ],
    searchRegions: ['us', 'gb', 'de', 'fr', 'dk'],
    fallbackQueries: [
      '("IKEA" OR "JYSK" OR "Wayfair" OR "Dunelm" OR "Maisons du Monde") (furniture OR decor OR stores OR sourcing)',
      '("Williams-Sonoma" OR "Ashley" OR "HomeGoods") (furniture OR home decor OR tariff OR sales)',
      '(outdoor patio furniture OR gardening products OR area rugs) (retail OR import OR Europe OR US)',
    ],
  },

  apparel_textile_bags: {
    id: 'apparel_textile_bags',
    name: '服装纺织与鞋帽箱包',
    dayOfWeek: 5, // 周五
    channels: [
      'Inditex',
      'Zara',
      'H&M',
      'Primark',
      'Kiabi',
      'TJX',
      'Ross Stores',
      'Burlington',
      'LPP',
      'Sinsay',
      'Decathlon',
      'Macy\'s',
      'Zeeman',
      'KiK',
    ],
    rssFeeds: [
      {
        id: 'atb_fashionunited',
        name: 'FashionUnited',
        url: 'https://fashionunited.com/rss-news',
        regionHint: '欧洲',
      },
      {
        id: 'atb_footwear_news',
        name: 'Footwear News',
        url: 'https://footwearnews.com/feed/',
        regionHint: '北美',
      },
      {
        id: 'atb_sgb_media',
        name: 'SGB Media (Activewear)',
        url: 'https://sgbonline.com/feed/',
        regionHint: '北美',
      },
    ],
    seedTopics: [
      'apparel footwear sourcing shift & EU textile regulation',
      'fast fashion & off-price retail expansion',
      'home textiles bedding luggage demand',
      'sportswear athleisure retail chain performance',
    ],
    searchRegions: ['us', 'gb', 'es', 'de', 'pl'],
    fallbackQueries: [
      '("Primark" OR "H&M" OR "Inditex" OR "Kiabi" OR "Sinsay") (apparel OR stores OR supply chain OR sourcing)',
      '("TJX" OR "Ross Stores" OR "Burlington" OR "Decathlon") (footwear OR apparel OR expansion OR earnings)',
      '(textile OR footwear OR luggage OR home textiles) (EU OR US) (regulation OR tariff OR sourcing)',
    ],
  },

  toys_pets_personal_care: {
    id: 'toys_pets_personal_care',
    name: '玩具母婴与礼品个护',
    dayOfWeek: 6, // 周六
    channels: [
      'Smyths Toys',
      'JouéClub',
      'Juguettos',
      'PetSmart',
      'Petco',
      'Fressnapf',
      'Arcaplanet',
      'dm-drogerie markt',
      'Rossmann',
      'Kruidvat',
      'Boots',
      'Normal',
      'Staples',
      'Officeworks',
      'Michaels',
      'REI',
      "Dick's Sporting Goods",
    ],
    rssFeeds: [
      {
        id: 'tpp_toy_book',
        name: 'The Toy Book',
        url: 'https://toybook.com/feed/',
        regionHint: '北美',
      },
      {
        id: 'tpp_toy_world',
        name: 'Toy World Magazine',
        url: 'https://toyworldmag.co.uk/feed/',
        regionHint: '欧洲',
      },
      {
        id: 'tpp_petfood_industry',
        name: 'Petfood Industry',
        url: 'https://www.petfoodindustry.com/rss',
        regionHint: '北美',
      },
      {
        id: 'tpp_sgb_media',
        name: 'SGB Media',
        url: 'https://sgbonline.com/feed/',
        regionHint: '北美',
      },
    ],
    seedTopics: [
      'toy safety regulation & holiday toy retail',
      'pet supplies retail chain & private label',
      'European drugstore personal care beauty devices',
      'camping outdoor sporting goods & stationery retail',
    ],
    searchRegions: ['us', 'de', 'gb', 'fr', 'au'],
    fallbackQueries: [
      '("PetSmart" OR "Petco" OR "Fressnapf" OR "Arcaplanet") (pet supplies OR retail OR private label)',
      '("dm" OR "Rossmann" OR "Kruidvat" OR "Boots" OR "Normal") (personal care OR beauty OR stores)',
      '("Smyths" OR "Michaels" OR "REI" OR "Dick\'s Sporting Goods" OR "Officeworks") (toys OR outdoor OR retail)',
    ],
  },

  healthcare_food: {
    id: 'healthcare_food',
    name: '医药保健与食品特色（含全球贸易宏观）',
    dayOfWeek: 0, // 周日
    channels: [
      'CVS',
      'Walgreens',
      'Kroger',
      'Albertsons',
      'Edeka',
      'REWE',
      'E.Leclerc',
      'Publix',
      'Woolworths AU',
      'Coles',
      'Shoprite',
    ],
    rssFeeds: [
      {
        id: 'hf_medtech_dive',
        name: 'MedTech Dive',
        url: 'https://www.medtechdive.com/feeds/news/',
        regionHint: '北美',
      },
      {
        id: 'hf_food_dive',
        name: 'Food Dive',
        url: 'https://www.fooddive.com/feeds/news/',
        regionHint: '北美',
      },
    ],
    seedTopics: [
      'medical devices & home healthcare FDA CE compliance',
      'packaged food beverage private label & retail',
      'US EU China tariff trade policy freight shipping',
      'global retail sourcing diversification supply chain',
    ],
    searchRegions: ['us', 'de', 'fr', 'au'],
    fallbackQueries: [
      '("CVS" OR "Walgreens" OR "Kroger" OR "Edeka" OR "REWE") (healthcare OR food OR retail OR supply chain)',
      '(medical devices OR home healthcare OR supplements) (FDA OR Europe OR import OR sourcing)',
      '(US tariff OR EU customs OR ocean freight) (China exports OR retail sourcing OR manufacturing)',
    ],
  },
};

export const ALL_CLUSTER_IDS = Object.keys(CLUSTER_CONFIGS) as ClusterId[];

export function getClusterForDayOfWeek(dayOfWeek: number): ClusterConfig {
  const found = Object.values(CLUSTER_CONFIGS).find((c) => c.dayOfWeek === dayOfWeek);
  return found || CLUSTER_CONFIGS.daily_goods_tableware;
}
