/**
 * Chapter 1: What is a black hole? The widget compares how fast you must travel to leave five objects,
 * as a share of the speed of light. Earth and the Sun barely register; a neutron star needs over half of c;
 * the Sun squeezed to ~3 km needs all of it, and that is a black hole.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Meter } from "../components/widgets/Meter";
import { Picker } from "../components/widgets/Picker";
import { Readout } from "../components/widgets/Readout";
import {
  formatLength,
  formatNumber,
  formatPercent,
} from "../components/widgets/format";
import "../components/widgets/widgets.css";
import { C } from "../physics/constants";
import { ESCAPE_OBJECTS, escapeFraction } from "./escapeData";

export function Escape() {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? "en";
  const [id, setId] = useState("earth");
  const obj = ESCAPE_OBJECTS.find((o) => o.id === id) ?? ESCAPE_OBJECTS[0];
  const fraction = escapeFraction(obj);
  const kmPerS = (fraction * C) / 1000;

  return (
    <>
      <p className="chapter__body">{t("chapters.escape.body")}</p>
      <div className="widget">
        <Picker
          name="escape-object"
          legend={t("chapters.escape.widget.legend")}
          options={ESCAPE_OBJECTS.map((o) => ({
            id: o.id,
            label: t(`chapters.escape.widget.objects.${o.id}.name`),
          }))}
          value={id}
          onChange={setId}
        />
        <Meter
          fraction={fraction}
          endLabel={t("chapters.escape.widget.lightSpeed")}
        />
        <dl className="readouts">
          <Readout label={t("chapters.escape.widget.radius")}>
            {formatLength(obj.radius, lang)}
          </Readout>
          <Readout label={t("chapters.escape.widget.speed")}>
            {formatNumber(kmPerS, lang, kmPerS >= 1000 ? 0 : 1)} km/s
          </Readout>
          <Readout label={t("chapters.escape.widget.share")}>
            {formatPercent(fraction, lang)}
          </Readout>
        </dl>
        <p className="widget__note" aria-live="polite">
          {t(`chapters.escape.widget.objects.${obj.id}.desc`)}
        </p>
      </div>
    </>
  );
}
