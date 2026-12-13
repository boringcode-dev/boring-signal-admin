import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";

import type {
  ArticlePreviewDto,
  PreviewBlockDto,
  PreviewSegmentDto,
  PreviewTextBlockDto,
} from "@shared/reads";

import { Button } from "@/components/ui/button";
import { ApiError, apiFetch } from "@/lib/api";
import { formatDateTime, safeExternalUrl } from "@/lib/format";

/**
 * boring-signal's article preview for one stored item. The first read is
 * cache-only: signal edge-caches preview blocks for 30 minutes after a reader
 * opens the article. A miss offers an explicit fetch, which runs signal's
 * extraction pipeline only when clicked.
 */
export function ArticlePreview({ itemId }: { itemId: number }) {
  const queryClient = useQueryClient();
  const queryKey = ["item-preview", itemId];

  const preview = useQuery({
    queryKey,
    queryFn: () => apiFetch<ArticlePreviewDto>(`/items/${itemId}/preview`),
    retry: false,
  });

  const fetchPreview = useMutation({
    mutationFn: () =>
      apiFetch<ArticlePreviewDto>(`/items/${itemId}/preview?fetch=1`),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKey, data);
    },
  });

  if (preview.isPending) {
    return (
      <p className="text-sm text-muted-foreground">Checking preview cache…</p>
    );
  }

  if (preview.isError) {
    return (
      <p className="text-sm text-muted-foreground">
        Could not read the preview cache: {preview.error.message}
      </p>
    );
  }

  const data = preview.data;
  const hasContent = data.blocks.length > 0;

  return (
    <div className="space-y-3">
      {hasContent ? (
        <>
          <PreviewMeta preview={data} />
          <PreviewBlocks blocks={data.blocks} />
        </>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Not in the preview cache. Previews are cached for 30 minutes after
            an article is opened in the reader; fetching runs the extraction
            pipeline now.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={fetchPreview.isPending}
            onClick={() => fetchPreview.mutate()}
          >
            {fetchPreview.isPending ? "Fetching…" : "Fetch preview"}
          </Button>
        </div>
      )}
      {fetchPreview.isError ? (
        <p className="text-xs text-destructive" role="status">
          {fetchPreview.error instanceof ApiError &&
          fetchPreview.error.status === 429
            ? "Preview rate limit reached — try again in a minute."
            : `Could not fetch the preview: ${fetchPreview.error.message}`}
        </p>
      ) : null}
    </div>
  );
}

function PreviewMeta({ preview }: { preview: ArticlePreviewDto }) {
  const parts = [
    preview.siteName,
    preview.byline,
    preview.readingMinutes !== null
      ? `${preview.readingMinutes} min read`
      : null,
    preview.publishedAt ? formatDateTime(preview.publishedAt) : null,
  ].filter((part): part is string => typeof part === "string" && part !== "");

  if (parts.length === 0) return null;
  return <p className="text-xs text-muted-foreground">{parts.join(" · ")}</p>;
}

/** Consecutive list blocks are one bulleted list. */
function PreviewBlocks({ blocks }: { blocks: PreviewBlockDto[] }) {
  const rendered: ReactNode[] = [];
  let listItems: ReactNode[] = [];

  const flushList = () => {
    if (listItems.length === 0) return;
    rendered.push(
      <ul
        key={`list-${rendered.length}`}
        className="list-disc space-y-1 pl-5 text-sm"
      >
        {listItems}
      </ul>,
    );
    listItems = [];
  };

  blocks.forEach((block, index) => {
    if (block.type === "list") {
      listItems.push(<li key={index}>{blockContent(block)}</li>);
      return;
    }
    flushList();
    rendered.push(<PreviewBlock key={index} block={block} />);
  });
  flushList();

  return <div className="space-y-3">{rendered}</div>;
}

function blockContent(block: PreviewTextBlockDto): ReactNode {
  return "segments" in block ? (
    <Segments segments={block.segments} />
  ) : (
    block.text
  );
}

function Segments({ segments }: { segments: PreviewSegmentDto[] }) {
  return (
    <>
      {segments.map((segment, index) => {
        const content = segment.code ? (
          <code className="font-mono text-xs">{segment.text}</code>
        ) : (
          segment.text
        );
        const emphasized = segment.strong ? (
          <strong>{content}</strong>
        ) : segment.em ? (
          <em>{content}</em>
        ) : (
          content
        );
        const href = segment.href ? safeExternalUrl(segment.href) : null;
        return href ? (
          <a
            key={index}
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            className="underline underline-offset-2"
          >
            {emphasized}
          </a>
        ) : (
          <span key={index}>{emphasized}</span>
        );
      })}
    </>
  );
}

function PreviewBlock({ block }: { block: PreviewBlockDto }) {
  switch (block.type) {
    case "heading":
      return <h4 className="text-sm font-medium">{blockContent(block)}</h4>;
    case "paragraph":
      return <p className="text-sm leading-relaxed">{blockContent(block)}</p>;
    case "list":
      return (
        <ul className="list-disc pl-5 text-sm">
          <li>{blockContent(block)}</li>
        </ul>
      );
    case "quote":
      return (
        <blockquote className="border-l-2 pl-3 text-sm italic text-muted-foreground">
          {blockContent(block)}
        </blockquote>
      );
    case "code":
      return (
        <pre className="overflow-x-auto rounded-md bg-muted p-2 text-xs">
          <code>{block.text}</code>
        </pre>
      );
    case "image": {
      const src = safeExternalUrl(block.src);
      if (!src) return null;
      return (
        <figure className="space-y-1">
          <img
            src={src}
            alt={block.alt}
            loading="lazy"
            className="max-w-full rounded-md border"
          />
          {block.caption ? (
            <figcaption className="text-xs text-muted-foreground">
              {block.caption}
            </figcaption>
          ) : null}
        </figure>
      );
    }
    case "table": {
      const [head, ...body] = block.header
        ? [block.rows[0] ?? [], ...block.rows.slice(1)]
        : [[], ...block.rows];
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            {head.length > 0 ? (
              <thead>
                <tr>
                  {head.map((cell, index) => (
                    <th
                      key={index}
                      className="border-b px-2 py-1 text-left font-medium"
                    >
                      {cell}
                    </th>
                  ))}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {body.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td
                      key={cellIndex}
                      className="border-b px-2 py-1 align-top"
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    default:
      return null;
  }
}
