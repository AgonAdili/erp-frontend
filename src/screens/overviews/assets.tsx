/** Fixed assets: one place to start. The register's value, the work waiting (each item says what to do and has its
 * button: assets to activate, stickers to print, assets with no location or custodian, depreciation to run or post,
 * a count in progress), the processes a click away, and the register by class and by location. */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { API_BASE } from "@/api/client";
import { ColumnChart } from "@/charts";
import { DataTable, Kpi, Kpis, useCount } from "@/components/dashboard";
import { AlertTriangle, ChevronRight, Plus, Settings, Users } from "@/components/icons";
import { Button, LinkButton, Panel, Section } from "@/components/ui";
import { tr } from "@/i18n";
import { formatMoney, formatNumber, formatWhole, num } from "@/lib/format";
import { useList } from "@/meta/hooks";
import type { LucideIcon } from "@/components/icons";

import { BoxIcon, CalcIcon, CountIcon, DisposeIcon, FA, MoveIcon, PinIcon, TagIcon, useDashboard } from "../assets/common";
import { DepreciationDialog } from "../assets/depreciation";
import { FindAssetDialog } from "../assets/find";
import { LabelsDialog } from "../assets/labels";
import { ScanIcon } from "../assets/scanner";
import { listUrl, Overview } from "./common";

function Task({ icon: Icon, count, title, text, tone, children }: {
  icon: LucideIcon; count: number | undefined; title: string; text: string; tone?: "attention" | "info"; children: ReactNode;
}) {
  if (!count) return null;
  return (
    <div className={`fa-task${tone === "attention" ? " is-attention" : ""}`}>
      <span className="fa-task-ic"><Icon aria-hidden /></span>
      <div className="fa-task-body">
        <div className="fa-task-head"><strong className="num">{formatNumber(count, 0)}</strong> <span>{title}</span></div>
        <p className="small muted">{text}</p>
      </div>
      <div className="fa-task-acts">{children}</div>
    </div>
  );
}

function Process({ to, onClick, icon: Icon, title, text }: { to?: string; onClick?: () => void; icon: LucideIcon; title: string; text: string }) {
  const body = (<><span className="fa-proc-ic"><Icon aria-hidden /></span><span className="fa-proc-t"><strong>{title}</strong><span className="small muted">{text}</span></span><ChevronRight aria-hidden className="fa-proc-go" /></>);
  return to ? <Link className="fa-proc" to={to}>{body}</Link> : <button type="button" className="fa-proc" onClick={onClick}>{body}</button>;
}

export function AssetsOverview() {
  const q = useDashboard();
  const runs = useCount(`${API_BASE}/assets/depreciation-runs/`, { status: "DRAFT" }).data;
  const transfers = useCount(`${API_BASE}/assets/transfers/`, { status: "DRAFT" }).data;
  const disposals = useCount(`${API_BASE}/assets/disposals/`, { status: "DRAFT" }).data;
  const counting = useList(`${API_BASE}/assets/stocktakes/`, { status__in: "DRAFT,COUNTING", page_size: 3 });
  const [dialog, setDialog] = useState<"find" | "labels" | "depr" | null>(null);

  return (
    <Overview title={tr("Основни средства")} q={q} actions={<>
      <Button icon={ScanIcon} onClick={() => setDialog("find")}>{tr("Скенирај средство")}</Button>
      <Button icon={TagIcon} onClick={() => setDialog("labels")}>{tr("Печати етикети")}</Button>
      <LinkButton to={`/${FA}/new`} variant="primary" icon={Plus}>{tr("Ново средство")}</LinkButton>
    </>}>
      {(d) => {
        const cost = num(d.totals.cost), accum = num(d.totals.accum);
        const inUse = (d.by_status.ACTIVE ?? 0) + (d.by_status.INACTIVE ?? 0);
        const stocktakes = counting.data?.results ?? [];
        const work = (d.by_status.DRAFT ?? 0) + d.without_label + d.without_location + d.without_custodian + d.attention
          + (runs ?? 0) + (transfers ?? 0) + (disposals ?? 0) + stocktakes.length;
        return (
          <>
            <Kpis>
              <Kpi label={tr("Сегашна вредност")} value={formatWhole(d.totals.nbv)} unit="MKD" sub={tr("набавна {0} MKD", formatWhole(cost))} />
              <Kpi label={tr("Амортизирано")} value={formatWhole(accum)} unit="MKD" sub={cost ? tr("{0} % од набавната вредност", formatNumber((accum / cost) * 100, 1)) : undefined} />
              <Kpi label={tr("Средства во употреба")} value={formatNumber(inUse, 0)} sub={tr("{0} во регистарот", formatNumber(d.totals.n, 0))} to={listUrl(FA, { status: "ACTIVE" })} />
              <Kpi label={tr("Целосно амортизирани")} value={formatNumber(d.fully_depreciated, 0)} sub={tr("се уште во употреба")} to={listUrl(FA, { fully_depreciated: 1 })} />
            </Kpis>

            <Section n={1} title={tr("Што треба да се направи")}>
              {work ? (
                <div className="fa-tasks">
                  {stocktakes.map((s) => (
                    <div key={s.id} className="fa-task is-info">
                      <span className="fa-task-ic"><CountIcon aria-hidden /></span>
                      <div className="fa-task-body">
                        <div className="fa-task-head"><span>{tr("Попис во тек")}: <strong>{String(s.name)}</strong></span></div>
                        <p className="small muted">{String(s.code ?? "")} · {String(s.location_label ?? tr("сите локации"))}</p>
                      </div>
                      <div className="fa-task-acts"><LinkButton size="sm" variant="primary" icon={ScanIcon} to={`/assets/stocktakes/${s.id}`}>{tr("Продолжи со скенирање")}</LinkButton></div>
                    </div>
                  ))}
                  <Task icon={Plus} count={d.by_status.DRAFT} title={tr("средства во нацрт")} tone="attention"
                    text={tr("Внесени, но уште не се активирани: не се амортизираат и не влегуваат во попис.")}>
                    <LinkButton size="sm" to={listUrl(FA, { status: "DRAFT" })}>{tr("Прегледај и активирај")}</LinkButton>
                  </Task>
                  <Task icon={TagIcon} count={d.without_label} title={tr("средства без етикета")}
                    text={tr("Испечатете ги етикетите и залепете ги на средствата пред пописот.")}>
                    <Button size="sm" variant="primary" onClick={() => setDialog("labels")}>{tr("Печати етикети")}</Button>
                    <LinkButton size="sm" to={listUrl(FA, { open: 1, label_printed_at__isnull: "true", status: "ACTIVE" })}>{tr("Листа")}</LinkButton>
                  </Task>
                  <Task icon={CalcIcon} count={runs} title={tr("амортизации чекаат книжење")} tone="attention"
                    text={tr("Пресметани, а не книжени во главната книга.")}>
                    <LinkButton size="sm" to={listUrl("assets/depreciation-runs", { status: "DRAFT" })}>{tr("Отвори")}</LinkButton>
                  </Task>
                  <Task icon={AlertTriangle} count={d.attention} title={tr("средства ќе бидат прескокнати при амортизација")} tone="attention"
                    text={tr("Недостасува амортизациона група, век на траење или стапка.")}>
                    <Button size="sm" onClick={() => setDialog("depr")}>{tr("Види зошто")}</Button>
                  </Task>
                  <Task icon={PinIcon} count={d.without_location} title={tr("средства без локација")}
                    text={tr("Без локација средството не влегува во попис по локација.")}>
                    <LinkButton size="sm" to={listUrl(FA, { open: 1, asset_location__isnull: "true" })}>{tr("Дополни")}</LinkButton>
                  </Task>
                  <Task icon={Users} count={d.without_custodian} title={tr("средства без задолжено лице")}
                    text={tr("Никој не е задолжен за нив.")}>
                    <LinkButton size="sm" to={listUrl(FA, { open: 1, custodian__isnull: "true" })}>{tr("Дополни")}</LinkButton>
                  </Task>
                  <Task icon={MoveIcon} count={transfers} title={tr("преноси во нацрт")} text={tr("Чекаат потврда; средството сè уште е на старата локација.")}>
                    <LinkButton size="sm" to={listUrl("assets/transfers", { status: "DRAFT" })}>{tr("Отвори")}</LinkButton>
                  </Task>
                  <Task icon={DisposeIcon} count={disposals} title={tr("отуѓувања во нацрт")} text={tr("Чекаат книжење.")}>
                    <LinkButton size="sm" to={listUrl("assets/disposals", { status: "DRAFT" })}>{tr("Отвори")}</LinkButton>
                  </Task>
                </div>
              ) : <p className="fa-alldone">{tr("Сè е средено: нема средства што чекаат.")}</p>}
            </Section>

            <Section n={2} title={tr("Процеси")}>
              <div className="fa-procs">
                <Process to={`/${FA}`} icon={BoxIcon} title={tr("Регистар")} text={tr("Сите средства, пребарување, етикети")} />
                <Process onClick={() => setDialog("depr")} icon={CalcIcon} title={tr("Амортизација")} text={tr("Месечна или годишна пресметка")} />
                <Process to="/assets/stocktakes" icon={CountIcon} title={tr("Попис")} text={tr("Годишен попис со скенер")} />
                <Process to="/assets/transfers" icon={MoveIcon} title={tr("Преноси")} text={tr("Локација, оддел, задолжено лице")} />
                <Process to="/assets/disposals" icon={DisposeIcon} title={tr("Отуѓувања")} text={tr("Продажба, расход, отпис")} />
                <Process to="/assets/locations" icon={PinIcon} title={tr("Локации")} text={tr("Каде се средствата; етикети за вратите")} />
                <Process to="/assets/classes" icon={Settings} title={tr("Класи и амортизациони групи")} text={tr("Конта и стапки")} />
              </div>
            </Section>

            <Section n={3} title={tr("Регистар")}>
              <div className="grid-2">
                <Panel title={tr("По класа")} sub={tr("Сегашна вредност и амортизирано")}>
                  {d.by_class.length ? (
                    <ColumnChart title={tr("Средства по класа")} stacked data={d.by_class.map((r) => ({ label: String(r.asset_class__name ?? r.asset_class__code ?? "—"), nbv: num(r.nbv), accum: num(r.accum) }))}
                      series={[{ key: "nbv", name: tr("Сегашна вредност") }, { key: "accum", name: tr("Амортизирано") }]} />
                  ) : <p className="small muted">{tr("Регистарот е празен.")}</p>}
                </Panel>
                <Panel title={tr("По локација")} sub={tr("Каде се средствата")} flush>
                  <DataTable rows={d.by_location} maxHeight={340} empty={tr("Нема средства")} columns={[
                    { key: "asset_location__name", label: tr("Локација"), render: (r) => String(r.asset_location__name ?? tr("Без локација")),
                      to: (r) => listUrl(FA, r.asset_location ? { asset_location: Number(r.asset_location), open: 1 } : { asset_location__isnull: "true", open: 1 }) },
                    { key: "n", label: tr("Средства"), kind: "number" }, { key: "nbv", label: tr("Сегашна вредност"), kind: "money" }]} />
                </Panel>
              </div>
              <Panel title={tr("По класа")} flush>
                <DataTable rows={d.by_class} columns={[
                  { key: "asset_class__name", label: tr("Класа"), render: (r) => String(r.asset_class__name ?? r.asset_class__code ?? "—") },
                  { key: "n", label: tr("Број"), kind: "number" }, { key: "cost", label: tr("Набавна"), kind: "money" },
                  { key: "accum", label: tr("Амортизирано"), kind: "money" }, { key: "nbv", label: tr("Сегашна"), kind: "money" }]}
                  footer={d.by_class.length > 1 ? <tfoot><tr><td>{tr("Вкупно")}</td><td className="num">{formatNumber(d.totals.n, 0)}</td>
                    <td className="num">{formatMoney(cost)}</td><td className="num">{formatMoney(accum)}</td><td className="num">{formatMoney(d.totals.nbv)}</td></tr></tfoot> : undefined} />
              </Panel>
            </Section>
            {dialog === "find" ? <FindAssetDialog onClose={() => setDialog(null)} /> : null}
            {dialog === "labels" ? <LabelsDialog target={{ kind: "unlabelled" }} onClose={() => setDialog(null)} /> : null}
            {dialog === "depr" ? <DepreciationDialog onClose={() => setDialog(null)} /> : null}
          </>
        );
      }}
    </Overview>
  );
}

