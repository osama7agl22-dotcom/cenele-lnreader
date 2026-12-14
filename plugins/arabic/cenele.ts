import { fetchApi, fetchViaWebview } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { Plugin } from '@/types/plugin';
import { CheerioAPI, load as parseHTML } from 'cheerio';

type VolumeMeta = {
  num: number;
  count: number;
};

type ChapterSession = {
  postId: string;
  nonce: string;
  volumes: VolumeMeta[];
};

type ChapterPagePayload = {
  success?: boolean;
  html?: string;
  total?: number;
  has_more?: boolean;
  volumes?: { num?: number; count?: number }[];
  data?: { chapters_nonce?: string; section_nonce?: string };
};

const chapterPageSize = 50;
const allowedOrders = ['latest', 'views', 'rating', 'gems', 'alphabet'];
const restrictedGenres = ['بالغ', 'للكبار', 'أيتشي', 'ايتشي', 'إيتشي'];
const arabicMonths: Record<string, string> = {
  يناير: '01',
  فبراير: '02',
  مارس: '03',
  أبريل: '04',
  ابريل: '04',
  مايو: '05',
  يونيو: '06',
  يوليو: '07',
  أغسطس: '08',
  اغسطس: '08',
  سبتمبر: '09',
  أكتوبر: '10',
  اكتوبر: '10',
  نوفمبر: '11',
  ديسمبر: '12',
};

class CenelePlugin implements Plugin.PagePlugin {
  id = 'cenele';
  name = 'Cenele';
  icon = 'src/ar/cenele/icon.png';
  customCSS = 'src/ar/cenele/customCSS.css';
  site = 'https://cenele.com/';
  version = '1.0.6';
  imageRequestInit: Plugin.ImageRequestInit = {
    headers: { Referer: 'https://cenele.com/' },
  };

  filters = {
    order: {
      label: 'الترتيب',
      type: FilterTypes.Picker,
      value: 'latest',
      options: [
        { label: 'الأحدث', value: 'latest' },
        { label: 'الأكثر مشاهدة', value: 'views' },
        { label: 'الأعلى تقييماً', value: 'rating' },
        { label: 'الأكثر تعزيزاً', value: 'gems' },
        { label: 'الترتيب الأبجدي', value: 'alphabet' },
      ],
    },
    genre: {
      label: 'التصنيف',
      type: FilterTypes.Picker,
      value: '',
      options: [
        { label: 'كل التصنيفات', value: '' },
        { label: 'أكشن', value: 'أكشن' },
        { label: 'استراتجي', value: 'استراتجي' },
        { label: 'العصر الحديث', value: 'العصر-الحديث' },
        { label: 'انتقام', value: 'انتقام' },
        { label: 'بطل شرير', value: 'بطل-شرير' },
        { label: 'بناء مملكة', value: 'بناء-مملكة' },
        { label: 'بوليسي', value: 'بوليسي' },
        { label: 'تاريخي', value: 'تاريخي' },
        { label: 'جوسي', value: 'جوسي' },
        { label: 'حروب', value: 'حروب' },
        { label: 'حريم', value: 'حريم' },
        { label: 'حياة يومية', value: 'حياة-يومية' },
        { label: 'خيال', value: 'خيال' },
        { label: 'خيال علمي', value: 'خيال-علمي' },
        { label: 'دراما', value: 'دراما' },
        { label: 'رعب', value: 'رعب' },
        { label: 'رومانسية', value: 'رومانسية' },
        { label: 'رياضي', value: 'رياضي' },
        { label: 'زيانشيا', value: 'xianxia' },
        { label: 'سحر', value: 'سحر' },
        { label: 'سنين', value: 'سنين' },
        { label: 'شريحة حياة', value: 'شريحة-حياة' },
        { label: 'شوانهوان', value: 'xuanhuan' },
        { label: 'شوجو', value: 'شوجو' },
        { label: 'شونين', value: 'شونين' },
        { label: 'شيانشيا', value: 'شيانشيا' },
        { label: 'عسكري', value: 'عسكري' },
        { label: 'غموض', value: 'غموض' },
        { label: 'فانتازيا', value: 'فانتازيا' },
        { label: 'فنون قتالية', value: 'فنون-قتالية' },
        { label: 'قوى خارقة', value: 'قوى-خارقة' },
        { label: 'كوميديا', value: 'كوميديا' },
        { label: 'مأساة', value: 'مأساة' },
        { label: 'مدرسي', value: 'مدرسي' },
        { label: 'مصاصي دماء', value: 'مصاصي-دماء' },
        { label: 'مظلمة', value: 'مظلمة' },
        { label: 'مغامرة', value: 'مغامرة' },
        { label: 'مكتملة', value: 'مكتملة' },
        { label: 'نفسي', value: 'نفسي' },
        { label: 'نهاية العالم', value: 'نهاية-العالم' },
        { label: 'واب تون', value: 'واب-تون' },
        { label: 'وان شوت', value: 'وان-شوت' },
        { label: 'متوقفة', value: 'stoped' },
      ],
    },
  } satisfies Filters;

  private ajaxUrl = this.site + 'wp-admin/admin-ajax.php';
  private sessions = new Map<string, ChapterSession>();
  private pageHtml = '';
  private webviewReady = false;
  private browserUa =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const requestedOrder = showLatestNovels
      ? 'latest'
      : filters?.order?.value || 'latest';
    const order =
      allowedOrders.indexOf(requestedOrder) >= 0 ? requestedOrder : 'latest';
    const genre = this.allowedGenre(filters?.genre?.value || '');
    const page = pageNo > 0 ? pageNo : 1;
    const url = this.libraryUrl(page, order, genre);
    const $ = await this.loadPage(url);
    return this.dedupe(this.parseLibraryCards($));
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const term = searchTerm.trim();
    if (!term) return [];
    const page = pageNo > 0 ? pageNo : 1;
    const url = new URL(page > 1 ? `${this.site}page/${page}/` : this.site);
    url.searchParams.set('s', term);
    url.searchParams.set('post_type', 'wp-manga');
    const $ = await this.loadPage(url.toString(), true);
    return this.dedupe(this.parseSearchRows($));
  }

  async parseNovel(
    novelPath: string,
  ): Promise<Plugin.SourceNovel & { totalPages: number }> {
    try {
      return await this.parseNovelUnsafe(novelPath);
    } catch (error) {
      return this.failedNovel(novelPath, error);
    }
  }

  private failedNovel(
    novelPath: string,
    error: unknown,
  ): Plugin.SourceNovel & { totalPages: number } {
    const path = this.toPath(this.resolveUrl(novelPath, true)) || novelPath;
    const detail =
      error instanceof Error && error.message
        ? error.message
        : 'تعذر فتح الرواية.';
    return {
      path,
      name: 'تعذر فتح الرواية',
      summary: detail,
      totalPages: 1,
      chapters: [
        {
          name: detail.slice(0, 140),
          path: `${path}cenele-error/`,
          page: '1',
        },
      ],
    };
  }

  private async parseNovelUnsafe(
    novelPath: string,
  ): Promise<Plugin.SourceNovel & { totalPages: number }> {
    const novelUrl = this.resolveUrl(novelPath, true);
    const requestedPath = this.toPath(novelUrl) || novelPath;
    const $ = await this.loadPage(novelUrl);
    const heading = $('h1.nhv-novel-title')
      .first()
      .text()
      .replace(/\s+/g, ' ')
      .trim();
    const metaTitle = ($('meta[property="og:title"]').attr('content') || '')
      .split('|')[0]
      .trim();
    const name = heading || metaTitle;
    if (!name || /cloudflare|blocked|attention required/i.test(name)) {
      throw createPluginError(PluginError.NovelNotFound, {
        message: 'تعذر العثور على صفحة الرواية.',
        url: novelUrl,
      });
    }

    const genres = this.genreNames($);
    if (genres.some(genre => this.isRestrictedGenre(genre))) {
      throw createPluginError(PluginError.EmptyContent, {
        message:
          'تم استبعاد هذه الرواية لأنها ضمن تصنيف مخصص للبالغين أو مقيد بالعمر.',
        url: novelUrl,
      });
    }

    const meta = this.metaFields($);
    const novel: Plugin.SourceNovel & { totalPages: number } = {
      path: requestedPath,
      name,
      chapters: [],
      totalPages: 1,
    };
    const cover = this.coverFrom($('.nhv-novel-cover img').first());
    if (cover) novel.cover = cover;
    if (genres.length) novel.genres = genres.join(',');
    const summary = this.summaryText($);
    if (summary) novel.summary = summary;
    if (meta['المؤلف']) novel.author = this.cleanPerson(meta['المؤلف']);
    const status = this.mapStatus(meta['الحالة'] || '');
    if (status) novel.status = status;

    const rating = this.rating($);
    if (rating) {
      novel.rating = rating.score;
      if (rating.count) novel.ratingCount = rating.count;
    }

    const info: { label: string; value: string }[] = [];
    if (meta['المترجم']) {
      info.push({
        label: 'المترجم',
        value: this.cleanPerson(meta['المترجم']),
      });
    }
    if (meta['النوع']) info.push({ label: 'النوع', value: meta['النوع'] });
    if (meta['الفصول']) info.push({ label: 'الفصول', value: meta['الفصول'] });
    if (meta['المشاهدات']) {
      info.push({ label: 'المشاهدات', value: meta['المشاهدات'] });
    }
    const words = $('.nhv-novel-word-count strong').first().text().trim();
    if (words) info.push({ label: 'عدد الكلمات', value: words });
    const latest = $('.nhv-novel-recent__list li.wp-manga-chapter a')
      .first()
      .text()
      .replace(/\s+/g, ' ')
      .trim();
    if (latest) info.push({ label: 'آخر فصل', value: latest });
    if (info.length) novel.info = info;

    let chapters: Plugin.ChapterItem[] = [];
    let chapterLoadError = '';
    try {
      const session = await this.openChapterSession(novelUrl, $);
      this.sessions.set(novel.path, session);
      const plan = this.pagePlan(session.volumes);
      novel.totalPages = Math.max(1, plan.length);
      if (plan.length) {
        chapters = await this.chaptersFor(session, plan[0], novelUrl);
      }
    } catch (error) {
      chapterLoadError =
        error instanceof Error ? error.message : String(error);
      chapters = [];
    }
    if (!chapters.length) {
      chapters = this.oldestFirst(
        this.parseChapterList(
          $,
          '.nhv-novel-recent__list li.wp-manga-chapter, .listing-chapters_wrap li.wp-manga-chapter, .nhv-novel-recent__list li, .listing-chapters_wrap li',
        ).concat(this.parseChapterAnchors($, novelUrl)),
      );
      novel.totalPages = 1;
    }
    novel.chapters = this.uniqueChapters(chapters);
    if (!novel.chapters.length) {
      throw createPluginError(PluginError.EmptyContent, {
        message: chapterLoadError
          ? `تعذر تحميل فصول الرواية: ${chapterLoadError}`
          : 'لم يتم العثور على روابط فصول في صفحة الرواية.',
        url: novelUrl,
      });
    }
    return novel;
  }

  async parsePage(novelPath: string, page: string): Promise<Plugin.SourcePage> {
    const pageNo = Number.parseInt(page, 10);
    if (!Number.isFinite(pageNo) || pageNo < 1) {
      throw createPluginError(PluginError.InvalidResponse, {
        message: 'رقم صفحة الفصول غير صالح.',
      });
    }
    const path = this.toPath(this.resolveUrl(novelPath, true)) || novelPath;
    let session = this.sessions.get(path);
    const novelUrl = this.resolveUrl(path, true);
    if (!session) {
      const $ = await this.loadPage(novelUrl);
      const genres = this.genreNames($);
      if (genres.some(genre => this.isRestrictedGenre(genre))) {
        throw createPluginError(PluginError.EmptyContent, {
          message:
            'تم استبعاد هذه الرواية لأنها ضمن تصنيف مخصص للبالغين أو مقيد بالعمر.',
          url: novelUrl,
        });
      }
      try {
        session = await this.openChapterSession(novelUrl, $);
        this.sessions.set(path, session);
      } catch {
        if (pageNo !== 1) return { chapters: [] };
        return {
          chapters: this.uniqueChapters(
            this.oldestFirst(
              this.parseChapterList(
                $,
                '.nhv-novel-recent__list li.wp-manga-chapter, .listing-chapters_wrap li.wp-manga-chapter',
              ),
            ),
          ),
        };
      }
    }
    const plan = this.pagePlan(session.volumes);
    const target = plan[pageNo - 1];
    if (!target) return { chapters: [] };
    return { chapters: await this.chaptersFor(session, target, novelUrl) };
  }

  async parseChapter(chapterPath: string): Promise<string> {
    const chapterUrl = this.resolveUrl(chapterPath, false);
    const $ = await this.loadPage(chapterUrl);
    const root = $('.reading-content').first();
    if (!root.length) {
      throw createPluginError(PluginError.ChapterNotFound, {
        message:
          'تعذر العثور على محتوى هذا الفصل. قد يكون محذوفاً أو غير متاح.',
        url: chapterUrl,
      });
    }
    root
      .find(
        'script, style, noscript, iframe, form, .nhv-reader-promo, .nhv-reader-store-promo, .nhv-reading-chapter-head, .nhv-chapter-disclaimer, .adsbygoogle, .code-block',
      )
      .remove();
    root.find('blockquote[inert], blockquote[data-nosnippet]').remove();

    const story = root.find('story-fold').first();
    const source = story.length ? story : root;
    const parts: string[] = [];
    source.find('p, h2, h3, h4').each((_, element) => {
      const node = $(element);
      if (
        node.parents('blockquote[inert], blockquote[data-nosnippet]').length
      ) {
        return;
      }
      const text = node.text().replace(/\s+/g, ' ').trim();
      const html = (node.html() || '').trim();
      if (!text && !node.find('img').length) return;
      const tag = node.is('h2')
        ? 'h2'
        : node.is('h3')
          ? 'h3'
          : node.is('h4')
            ? 'h4'
            : 'p';
      parts.push(`<${tag}>${html}</${tag}>`);
    });

    const plain = parts
      .join('\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const locked =
      /يجب تسجيل الدخول|سجّل الدخول لقراءة|متاح للمشتركين|محتوى حصري|يتطلب اشتراك|للأعضاء فقط|premium-block/i.test(
        root.text(),
      );
    if (plain.length < 80) {
      if (locked) {
        throw createPluginError(PluginError.AuthRequired, {
          message:
            'هذا الفصل غير متاح للزائر. لن يتم تجاوز العضوية أو الوصول المبكر.',
          url: chapterUrl,
        });
      }
      throw createPluginError(PluginError.EmptyContent, {
        message: 'محتوى الفصل فارغ أو تعذر استخراج النص.',
        url: chapterUrl,
      });
    }
    return parts.join('\n');
  }

  resolveUrl = (path: string) => {
    if (/^https?:\/\//i.test(path)) return path;
    return new URL(path, this.site).toString();
  };

  private async loadPage(url: string, search = false): Promise<CheerioAPI> {
    let html = '';
    if (!search && this.isContentPath(url)) {
      html = await this.webviewDocument(url);
    }
    let directError: unknown;
    if (!html || (this.isContentPath(url) && !this.hasReadableDocument(html))) {
      const direct = await this.fetchDirect(url, search);
      if (
        direct.ok &&
        (!this.isContentPath(url) || this.hasReadableDocument(direct.html))
      ) {
        html = direct.html;
      } else {
        directError = direct.error;
      }
    }
    if (!html.trim() || (this.isContentPath(url) && !this.hasReadableDocument(html))) {
      if (directError) throw directError;
      throw createPluginError(PluginError.EmptyContent, {
        message: 'أعاد الموقع صفحة فارغة.',
        url,
      });
    }
    this.pageHtml = html;
    return parseHTML(html);
  }

  private async fetchDirect(
    url: string,
    search: boolean,
  ): Promise<{ ok: boolean; html: string; finalUrl: string; error?: unknown }> {
    try {
      const response = await fetchApi(url, {
        headers: {
          Accept: '*/*',
          'Accept-Language': 'ar-SA,ar;q=0.9,en;q=0.8',
          'User-Agent': this.browserUa,
        },
      });
      checkResponse(response, search ? { search: true } : undefined);
      const html = await response.text();
      const finalUrl = response.url || url;
      assertNoChallenge(html, url, finalUrl);
      return { ok: Boolean(html.trim()), html, finalUrl };
    } catch (error) {
      return { ok: false, html: '', finalUrl: url, error };
    }
  }

  private async webviewDocument(url: string): Promise<string> {
    if (typeof fetchViaWebview !== 'function') return '';
    const chapter = /^\/cont\/[^/]+\/.+/.test(this.toPath(url) || '');
    const selector = chapter ? '.reading-content' : 'h1.nhv-novel-title';
    try {
      if (!this.webviewReady) {
        try {
          await fetchViaWebview(`${this.site}novel/`, {
            timeoutMs: 12000,
            settleMs: 200,
            waitForSelector: 'article.nhv-library-card',
            userAgent: this.browserUa,
          });
        } catch {
          // The novel page is still worth opening if the warm-up fails.
        }
        this.webviewReady = true;
      }
      const result = await fetchViaWebview(url, {
        timeoutMs: 20000,
        settleMs: 300,
        waitForSelector: selector,
        userAgent: this.browserUa,
      });
      const html = result && result.html ? result.html : '';
      return this.hasReadableDocument(html) ? html : '';
    } catch {
      return '';
    }
  }

  private isContentPath(url: string): boolean {
    const path = this.toPath(url) || '';
    return path.indexOf('/cont/') === 0;
  }

  private hasReadableDocument(html: string): boolean {
    if (/attention required|sorry, you have been blocked|cf-error-details/i.test(html)) {
      return false;
    }
    return (
      html.indexOf('nhv-novel-title') >= 0 ||
      html.indexOf('nhvNovelV2') >= 0 ||
      html.indexOf('reading-content') >= 0 ||
      html.indexOf('nhv-library-card') >= 0
    );
  }

  private libraryUrl(page: number, order: string, genre: string): string {
    const root = genre
      ? `${this.site}cont-genre/${encodeURIComponent(genre)}/`
      : `${this.site}novel/`;
    const paged = page > 1 ? `${root}page/${page}/` : root;
    const url = new URL(paged);
    url.searchParams.set('m_orderby', order);
    return url.toString();
  }

  private allowedGenre(value: string): string {
    const match = this.filters.genre.options.find(
      option => option.value === value,
    );
    return match ? match.value : '';
  }

  private parseLibraryCards($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    $('article.nhv-library-card').each((_, element) => {
      const card = $(element);
      const genreHit = card
        .find('.nhv-library-card__genres a')
        .toArray()
        .some(link =>
          this.isRestrictedGenre($(link).text(), $(link).attr('href')),
        );
      if (genreHit) return;
      const anchor = card.find('.nhv-library-card__title a').first();
      const name = anchor.text().replace(/\s+/g, ' ').trim();
      const path = this.novelPath(anchor.attr('href'));
      if (!name || !path) return;
      const novel: Plugin.NovelItem = { name, path };
      const cover = this.coverFrom(
        card.find('.nhv-library-card__cover img').first(),
      );
      if (cover) novel.cover = cover;
      novels.push(novel);
    });
    return novels;
  }

  private parseSearchRows($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    $('.tab-summary').each((_, element) => {
      const block = $(element);
      const row = block.closest('.row');
      const genreHit = row
        .find('a[href*="/cont-genre/"]')
        .toArray()
        .some(link =>
          this.isRestrictedGenre($(link).text(), $(link).attr('href')),
        );
      if (genreHit) return;
      const anchor = block.find('.post-title a').first();
      const name = anchor.text().replace(/\s+/g, ' ').trim();
      const path = this.novelPath(anchor.attr('href'));
      if (!name || !path) return;
      const novel: Plugin.NovelItem = { name, path };
      const cover = this.coverFrom(row.find('img').first());
      if (cover) novel.cover = cover;
      novels.push(novel);
    });
    return novels;
  }

  private novelPath(href: string | undefined): string | undefined {
    const path = this.toPath(href);
    if (!path || !/^\/cont\/[^/]+\/?$/.test(path)) return undefined;
    return path.endsWith('/') ? path : `${path}/`;
  }

  private toPath(href: string | undefined): string | undefined {
    if (!href) return undefined;
    try {
      const url = new URL(href, this.site);
      if (!url.hostname.endsWith('cenele.com')) return undefined;
      return url.pathname || undefined;
    } catch {
      return undefined;
    }
  }

  private coverFrom(image: {
    attr(name: string): string | undefined;
  }): string | undefined {
    const src =
      image.attr('data-src') ||
      image.attr('data-lazy-src') ||
      image.attr('src');
    if (!src) return undefined;
    const trimmed = src.trim();
    if (
      !trimmed ||
      trimmed.startsWith('data:') ||
      /placeholder|no-?cover/i.test(trimmed)
    ) {
      return undefined;
    }
    try {
      const url = new URL(trimmed, this.site);
      if (!/^https?:$/.test(url.protocol)) return undefined;
      return url.toString();
    } catch {
      return undefined;
    }
  }

  private genreNames($: CheerioAPI): string[] {
    const names: string[] = [];
    $('.nhv-novel-genres a').each((_, element) => {
      const name = $(element).text().replace(/\s+/g, ' ').trim();
      if (name && names.indexOf(name) < 0) names.push(name);
    });
    return names;
  }

  private isRestrictedGenre(name: string, href?: string): boolean {
    const normalized = name.replace(/\s+/g, ' ').trim();
    if (restrictedGenres.indexOf(normalized) >= 0) return true;
    if (!href) return false;
    let decoded = href;
    try {
      decoded = decodeURIComponent(href);
    } catch {
      decoded = href;
    }
    return restrictedGenres.some(
      genre => decoded.indexOf(`/cont-genre/${genre}`) >= 0,
    );
  }

  private metaFields($: CheerioAPI): Record<string, string> {
    const fields: Record<string, string> = {};
    $('.nhv-novel-meta > div').each((_, element) => {
      const block = $(element);
      const label = block
        .find('span')
        .first()
        .text()
        .replace(/\s+/g, ' ')
        .trim();
      const value = block
        .find('strong')
        .first()
        .text()
        .replace(/\s+/g, ' ')
        .trim();
      if (label && value) fields[label] = value;
    });
    return fields;
  }

  private summaryText($: CheerioAPI): string {
    const parts: string[] = [];
    $('.nhv-novel-synopsis')
      .find('p, h2, h3, h4')
      .each((_, element) => {
        const text = $(element).text().replace(/\s+/g, ' ').trim();
        if (!text || text === '\u00a0') return;
        if (/إقرأ وأكتب تعليقات|دعم المترجم|هدية للمترجم/.test(text)) return;
        parts.push(text);
      });
    return parts.join('\n\n');
  }

  private cleanPerson(value: string): string {
    return value.replace(/^(?:المترجم|المؤلف)\s*:\s*/, '').trim();
  }

  private mapStatus(value: string): NovelStatus | undefined {
    const text = value.trim();
    if (!text) return undefined;
    if (/مستمر/.test(text)) return NovelStatus.Ongoing;
    if (/مكتمل/.test(text)) return NovelStatus.Completed;
    if (/متوقف|متوقفة|hiatus/i.test(text)) return NovelStatus.OnHiatus;
    if (/ملغ/.test(text)) return NovelStatus.Cancelled;
    return NovelStatus.Unknown;
  }

  private rating($: CheerioAPI): { score: number; count?: number } | undefined {
    const raw = $('.nhv-simple-rating__avg')
      .first()
      .text()
      .replace(',', '.')
      .trim();
    const score = Number.parseFloat(raw);
    if (!Number.isFinite(score)) return undefined;
    const outOf = Number.parseFloat(
      $('.nhv-simple-rating__outof')
        .first()
        .text()
        .replace(/[^\d.]/g, ''),
    );
    const scaled = outOf > 5 ? (score * 5) / outOf : score;
    const count = Number.parseInt(
      $('.nhv-simple-rating__count').first().text().replace(/[^\d]/g, ''),
      10,
    );
    return {
      score: Number(scaled.toFixed(2)),
      count: Number.isFinite(count) ? count : undefined,
    };
  }

  private async openChapterSession(
    novelUrl: string,
    $: CheerioAPI,
  ): Promise<ChapterSession> {
    const scriptText = $('script')
      .toArray()
      .map(element => $(element).text())
      .find(text => text.indexOf('nhvNovelV2') >= 0);
    const config = this.configFromHtml(this.pageHtml || scriptText || '');
    const postId = config.postId;
    let nonce = config.nonce;
    if (!postId) {
      throw createPluginError(PluginError.InvalidResponse, {
        message: 'تغيرت بنية صفحة الرواية ولم يعد معرفها متاحاً.',
        url: novelUrl,
      });
    }
    if (!nonce) nonce = await this.refreshChapterNonce(novelUrl);
    const session: ChapterSession = { postId, nonce, volumes: [] };
    const meta = await this.chapterRequest(session, novelUrl, {
      action: 'nhv_manga_single_chapters_page',
      manga_id: postId,
      volume: '-1',
      page: '1',
      per_page: String(chapterPageSize),
      meta_only: '1',
      order: 'asc',
    });
    session.volumes = (meta.volumes || [])
      .map(volume => ({
        num: Number(volume.num),
        count: Number(volume.count) || 0,
      }))
      .filter(volume => Number.isFinite(volume.num) && volume.count > 0)
      .sort((left, right) => {
        if (left.num === 0 && right.num !== 0) return 1;
        if (right.num === 0 && left.num !== 0) return -1;
        return left.num - right.num;
      });
    return session;
  }

  private pagePlan(volumes: VolumeMeta[]): { volume: number; page: number }[] {
    const plan: { volume: number; page: number }[] = [];
    volumes.forEach(volume => {
      const pages = Math.ceil(volume.count / chapterPageSize);
      for (let page = 1; page <= pages; page += 1) {
        plan.push({ volume: volume.num, page });
      }
    });
    return plan;
  }

  private async chaptersFor(
    session: ChapterSession,
    target: { volume: number; page: number },
    novelUrl: string,
  ): Promise<Plugin.ChapterItem[]> {
    const payload = await this.chapterRequest(session, novelUrl, {
      action: 'nhv_manga_single_chapters_page',
      manga_id: session.postId,
      volume: String(target.volume),
      page: String(target.page),
      per_page: String(chapterPageSize),
      order: 'asc',
    });
    const html = payload.html || '';
    if (!html.trim()) return [];
    const $ = parseHTML(html);
    return this.parseChapterList($, 'li.wp-manga-chapter');
  }

  private parseChapterList(
    $: CheerioAPI,
    selector: string,
  ): Plugin.ChapterItem[] {
    const chapters: Plugin.ChapterItem[] = [];
    const seen = new Set<string>();
    $(selector).each((_, element) => {
      const item = $(element);
      const anchor = item.find('a').first();
      const href = anchor.attr('href');
      const path = this.toPath(href);
      if (!path || seen.has(path)) return;
      const extra = item
        .find('.nhv-chapter-name')
        .text()
        .replace(/\s+/g, ' ')
        .trim();
      const clone = anchor.clone();
      clone.find('.nhv-chapter-name').remove();
      const base = clone.text().replace(/\s+/g, ' ').trim();
      const name = extra ? `${base} - ${extra}` : base;
      if (!name) return;
      seen.add(path);
      const chapter: Plugin.ChapterItem = { name, path };
      const number = this.chapterNumber(name, path);
      if (number !== undefined) chapter.chapterNumber = number;
      const releaseTime = this.releaseTime(
        item.find('.chapter-release-date').text(),
      );
      if (releaseTime) chapter.releaseTime = releaseTime;
      chapters.push(chapter);
    });
    return chapters;
  }

  private parseChapterAnchors(
    $: CheerioAPI,
    novelUrl: string,
  ): Plugin.ChapterItem[] {
    const novelPath = this.toPath(novelUrl) || '';
    const prefix = novelPath.endsWith('/') ? novelPath : `${novelPath}/`;
    const chapters: Plugin.ChapterItem[] = [];
    $('a[href]').each((_, element) => {
      const anchor = $(element);
      const path = this.toPath(anchor.attr('href'));
      if (!path || !path.startsWith(prefix) || path === novelPath) return;
      const name = anchor.text().replace(/\s+/g, ' ').trim();
      if (!name || !/الفصل|chapter/i.test(name + ' ' + path)) return;
      chapters.push({ name, path });
    });
    const unique = new Map<string, Plugin.ChapterItem>();
    chapters.forEach(chapter => unique.set(chapter.path, chapter));
    return Array.from(unique.values());
  }

  private chapterNumber(name: string, path: string): number | undefined {
    const decoded = (() => {
      try {
        return decodeURIComponent(path);
      } catch {
        return path;
      }
    })();
    const match =
      name.match(/الفصل\s+([0-9]+(?:[.,][0-9]+)?)/) ||
      decoded.match(/الفصل-([0-9]+(?:[.,][0-9]+)?)/);
    if (!match) return undefined;
    const value = Number(match[1].replace(',', '.'));
    return Number.isFinite(value) ? value : undefined;
  }

  private releaseTime(raw: string): string | undefined {
    const text = raw.replace(/\s+/g, ' ').trim();
    const match = text.match(/([^\d\s,]+)\s+(\d{1,2}),\s*(\d{4})/);
    if (!match) return undefined;
    const month = arabicMonths[match[1]];
    if (!month) return undefined;
    return `${match[3]}-${month}-${match[2].padStart(2, '0')}`;
  }

  private configFromHtml(html: string): { postId?: string; nonce?: string } {
    const at = html.indexOf('nhvNovelV2');
    const source = at >= 0 ? html.slice(at, at + 4000) : html;
    const postId = /postId"\s*:\s*"(\d+)"/.exec(source)?.[1];
    const nonce = /chaptersNonce"\s*:\s*"([a-f0-9]+)"/.exec(source)?.[1];
    return { postId, nonce };
  }

  private uniqueChapters(
    chapters: Plugin.ChapterItem[],
  ): Plugin.ChapterItem[] {
    const seen = new Set<string>();
    const unique: Plugin.ChapterItem[] = [];
    chapters.forEach(chapter => {
      if (!chapter.path || !chapter.name || seen.has(chapter.path)) return;
      seen.add(chapter.path);
      chapter.page = chapter.page || '1';
      unique.push(chapter);
    });
    return unique;
  }

  private oldestFirst(chapters: Plugin.ChapterItem[]): Plugin.ChapterItem[] {
    const numbers = chapters
      .map(chapter => chapter.chapterNumber)
      .filter((value): value is number => value !== undefined);
    if (numbers.length >= 2 && numbers[0] > numbers[numbers.length - 1]) {
      return chapters.slice().reverse();
    }
    return chapters;
  }

  private formBody(params: Record<string, string>): string {
    const parts: string[] = [];
    Object.keys(params).forEach(key => {
      parts.push(
        `${encodeURIComponent(key)}=${encodeURIComponent(params[key] || '')}`,
      );
    });
    return parts.join('&');
  }

  private async chapterRequest(
    session: ChapterSession,
    referer: string,
    params: Record<string, string>,
  ): Promise<ChapterPagePayload> {
    let payload = await this.postAjax(referer, {
      ...params,
      nonce: session.nonce,
    });
    if (payload.success) return payload;
    session.nonce = await this.refreshChapterNonce(referer);
    payload = await this.postAjax(referer, { ...params, nonce: session.nonce });
    if (!payload.success) {
      throw createPluginError(PluginError.InvalidResponse, {
        message: 'تعذر تحميل قائمة الفصول من الموقع.',
        url: this.ajaxUrl,
      });
    }
    return payload;
  }

  private async refreshChapterNonce(referer: string): Promise<string> {
    const payload = await this.postAjax(referer, {
      action: 'nhv_refresh_front_nonces',
    });
    const nonce = payload.data?.chapters_nonce;
    if (!payload.success || !nonce) {
      throw createPluginError(PluginError.InvalidResponse, {
        message: 'تعذر تحديث تصريح قراءة قائمة الفصول.',
        url: this.ajaxUrl,
      });
    }
    return nonce;
  }

  private async postAjax(
    referer: string,
    params: Record<string, string>,
  ): Promise<ChapterPagePayload> {
    const response = await fetchApi(this.ajaxUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        'User-Agent': this.browserUa,
        Referer: referer,
      },
      body: this.formBody(params),
    });
    if (response.status === 404) {
      throw createPluginError(PluginError.NotFound, { url: this.ajaxUrl });
    }
    if (response.status === 429) {
      throw createPluginError(PluginError.RateLimited, {
        status: 429,
        url: this.ajaxUrl,
      });
    }
    if (!response.ok && response.status !== 403) {
      checkResponse(response);
    }
    let payload: ChapterPagePayload;
    try {
      payload = (await response.json()) as ChapterPagePayload;
    } catch {
      throw createPluginError(PluginError.InvalidResponse, {
        message: 'أعاد الموقع استجابة غير مفهومة.',
        url: this.ajaxUrl,
      });
    }
    if (!payload || typeof payload !== 'object') {
      throw createPluginError(PluginError.InvalidResponse, {
        url: this.ajaxUrl,
      });
    }
    return payload;
  }

  private dedupe(novels: Plugin.NovelItem[]): Plugin.NovelItem[] {
    const seen = new Set<string>();
    const unique: Plugin.NovelItem[] = [];
    novels.forEach(novel => {
      if (!novel.path || seen.has(novel.path)) return;
      seen.add(novel.path);
      unique.push(novel);
    });
    return unique;
  }
}

export default new CenelePlugin();
