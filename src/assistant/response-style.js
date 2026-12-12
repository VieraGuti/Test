function movie(title='') { return title ? `*${title}*` : 'esa película'; }

export function releaseAmbiguityText(title, options=[]) {
  const lines=options.slice(0,5).map((row,index)=>{
    const extra=[row.year, row.description].filter(Boolean).join(' · ');
    return `${index+1}. ${row.title}${extra ? ` — ${extra}` : ''}`;
  }).join('\n');
  return `Me salen varias películas para ${movie(title)}. ¿Cuál es?${lines ? `\n\n${lines}` : ''}`;
}

export function releaseExternalDateText({ title, dateLabel, spainSpecific=false, past=false, localFound=false }={}) {
  const local=localFound
    ? `En Zentral todavía no tenemos una fecha de estreno ni sesiones confirmadas para ${movie(title)}.`
    : `Todavía no tenemos ${movie(title)} programada en Zentral.`;
  const outside=spainSpecific
    ? `La fecha publicada para España es el *${dateLabel}*.`
    : `La fecha de estreno publicada fuera de Zentral es el *${dateLabel}*.`;
  const warning=past ? ` Esa fecha ya pasó; no significa que vaya a volver ahora al cine.` : '';
  return `${local}\n\n${outside}${warning}`;
}

export function releaseCinemaDateText({ title, dateLabel }={}) {
  return `En nuestra web ${movie(title)} aparece para el *${dateLabel}*. Los horarios todavía no están publicados en Kinetike; cuando salgan te puedo dar las sesiones exactas.`;
}

export function releaseNoDateText({ title, officialFound=false, externalChecked=true }={}) {
  if(officialFound) {
    return externalChecked
      ? `${movie(title)} aparece relacionada con nuestra web, pero todavía no tenemos fecha ni sesiones confirmadas y fuera tampoco encuentro una fecha suficientemente fiable.`
      : `${movie(title)} aparece relacionada con nuestra web, pero todavía no tenemos fecha ni sesiones confirmadas. Ahora mismo tampoco he podido completar la consulta externa.`;
  }
  return externalChecked
    ? `Todavía no tenemos ${movie(title)} programada en Zentral y no encuentro una fecha externa suficientemente fiable.`
    : `Todavía no tenemos ${movie(title)} programada en Zentral. La consulta externa no está disponible ahora mismo.`;
}

export function selectedChoiceAck(option) {
  const title=option?.title || 'esa';
  return title;
}
