import { ChannelType, PermissionFlagsBits } from 'discord.js';

export const NAMES = {
  staffRole:'Zentral Staff',
  categories: { info:'🎬 INFORMACIÓN', cinema:'🍿 CINE', community:'💬 COMUNIDAD', help:'🆘 AYUDA', staff:'🔒 STAFF' },
  channels: {
    welcome:'bienvenida', rules:'normas', info:'informacion', showtimes:'cartelera-y-sesiones', live:'en-directo', prices:'precios-y-combos', birthdays:'cumpleaños',
    alerts:'estrenos-y-avisos', ratings:'valoraciones', recs:'recomendaciones', chat:'cine-charla', consult:'consultas', tickets:'tickets', modlog:'registro-moderacion', ticketlog:'registro-tickets'
  }
};

export const SELF_ASSIGNABLE_ROLES = [
  { name:'Avisos de estrenos', label:'Avisos de estrenos', emoji:'🔔', description:'Recibe avisos generales de estrenos y novedades.' },
  { name:'Familia', label:'Familia', emoji:'👨‍👩‍👧', description:'Películas y novedades para ver en familia.' },
  { name:'Terror', label:'Terror', emoji:'😱', description:'Avisos y conversación sobre cine de terror.' },
  { name:'Acción', label:'Acción', emoji:'💥', description:'Estrenos y novedades de acción.' },
  { name:'Comedia', label:'Comedia', emoji:'😂', description:'Estrenos y novedades de comedia.' },
  { name:'Animación', label:'Animación', emoji:'🎨', description:'Películas de animación y familiares.' }
];

const READ_ONLY_DENY = [
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.SendMessagesInThreads,
  PermissionFlagsBits.CreatePublicThreads,
  PermissionFlagsBits.CreatePrivateThreads,
  PermissionFlagsBits.AddReactions
];

async function role(guild,name,opts={}) {
  let r=guild.roles.cache.find(x=>x.name===name);
  if(!r) r=await guild.roles.create({name,...opts});
  return r;
}

async function category(guild,name,mode='readonly',staffRole=null) {
  let c=guild.channels.cache.find(x=>x.type===ChannelType.GuildCategory && x.name===name);
  if(!c) c=await guild.channels.create({name,type:ChannelType.GuildCategory});

  // En V2.3 las categorías se normalizan también. Así eliminamos permisos viejos
  // que podían hacer que roles del servidor escribieran en paneles informativos.
  if(mode==='staff' && staffRole) {
    await c.permissionOverwrites.set([
      {id:guild.roles.everyone.id,deny:[PermissionFlagsBits.ViewChannel]},
      {id:staffRole.id,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.ManageMessages]}
    ]);
  } else {
    await c.permissionOverwrites.set([
      {
        id:guild.roles.everyone.id,
        allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory],
        deny:READ_ONLY_DENY
      },
      ...(staffRole ? [{
        id:staffRole.id,
        allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.SendMessages,PermissionFlagsBits.AddReactions,PermissionFlagsBits.ManageMessages]
      }] : [])
    ]);
  }
  return c;
}

function overwritesFor(guild,staffRole,mode='readonly') {
  if(mode==='staff') return [
    {id:guild.roles.everyone.id,deny:[PermissionFlagsBits.ViewChannel]},
    ...(staffRole ? [{id:staffRole.id,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ManageMessages]}] : [])
  ];

  if(mode==='public') return [
    {
      id:guild.roles.everyone.id,
      allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.SendMessages,PermissionFlagsBits.AddReactions],
      deny:[PermissionFlagsBits.CreatePrivateThreads]
    },
    ...(staffRole ? [{id:staffRole.id,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.SendMessages,PermissionFlagsBits.AddReactions,PermissionFlagsBits.ManageMessages]}] : [])
  ];

  return [
    {
      id:guild.roles.everyone.id,
      allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory],
      deny:READ_ONLY_DENY
    },
    ...(staffRole ? [{id:staffRole.id,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.SendMessages,PermissionFlagsBits.AddReactions,PermissionFlagsBits.ManageMessages]}] : [])
  ];
}

async function text(guild,name,parent,{topic,mode='readonly',staffRole=null}={}) {
  let c=guild.channels.cache.find(x=>x.type===ChannelType.GuildText && x.name===name);
  if(!c) {
    c=await guild.channels.create({
      name,
      type:ChannelType.GuildText,
      parent:parent.id,
      topic,
      permissionOverwrites:overwritesFor(guild,staffRole,mode)
    });
  } else {
    if(c.parentId!==parent.id) await c.setParent(parent.id,{lockPermissions:false});
    if(topic && c.topic!==topic) await c.setTopic(topic).catch(()=>{});
    // Usamos set(), no edit(): elimina overrides antiguos conflictivos de otros roles.
    // Los Administradores de Discord seguirán pudiendo escribir porque Administrator
    // ignora los overwrites; eso es comportamiento normal de Discord.
    await c.permissionOverwrites.set(overwritesFor(guild,staffRole,mode));
  }
  return c;
}

export async function ensureServerStructure(guild) {
  const staff=await role(guild,NAMES.staffRole,{permissions:[PermissionFlagsBits.ManageMessages]});
  for (const item of SELF_ASSIGNABLE_ROLES) await role(guild,item.name);

  const info=await category(guild,NAMES.categories.info,'readonly',staff);
  const cinema=await category(guild,NAMES.categories.cinema,'readonly',staff);
  const community=await category(guild,NAMES.categories.community,'readonly',staff);
  const help=await category(guild,NAMES.categories.help,'readonly',staff);
  const staffCat=await category(guild,NAMES.categories.staff,'staff',staff);

  const channels={};

  // Migración del nombre antiguo sin ñ, para no crear dos canales.
  const oldBirthdays=guild.channels.cache.find(x=>x.type===ChannelType.GuildText && x.name==='cumpleanos');
  const correctBirthdays=guild.channels.cache.find(x=>x.type===ChannelType.GuildText && x.name===NAMES.channels.birthdays);
  if(oldBirthdays && !correctBirthdays) await oldBirthdays.setName(NAMES.channels.birthdays).catch(()=>{});

  channels.welcome=await text(guild,NAMES.channels.welcome,info,{mode:'readonly',staffRole:staff});
  channels.rules=await text(guild,NAMES.channels.rules,info,{mode:'readonly',staffRole:staff});
  channels.info=await text(guild,NAMES.channels.info,info,{mode:'readonly',staffRole:staff});

  channels.showtimes=await text(guild,NAMES.channels.showtimes,cinema,{mode:'readonly',staffRole:staff});
  channels.live=await text(guild,NAMES.channels.live,cinema,{mode:'readonly',staffRole:staff,topic:'Qué se está proyectando ahora y próximas sesiones por sala. Se actualiza automáticamente.'});
  channels.prices=await text(guild,NAMES.channels.prices,cinema,{mode:'readonly',staffRole:staff});
  channels.birthdays=await text(guild,NAMES.channels.birthdays,cinema,{mode:'readonly',staffRole:staff});
  channels.alerts=await text(guild,NAMES.channels.alerts,cinema,{mode:'readonly',staffRole:staff});

  // Paneles gestionados por el bot. El público usa botones/modales, no escribe aquí.
  channels.ratings=await text(guild,NAMES.channels.ratings,community,{mode:'readonly',staffRole:staff});
  channels.recs=await text(guild,NAMES.channels.recs,community,{mode:'readonly',staffRole:staff});

  // ÚNICO canal público de conversación libre. Aquí sí actúa la moderación/spoilers.
  channels.chat=await text(guild,NAMES.channels.chat,community,{mode:'public',staffRole:staff});

  // Consultas y tickets son paneles de entrada. Al pulsar "Hablar con personal"
  // se crea un canal privado donde solo usuario + staff pueden escribir.
  channels.consult=await text(guild,NAMES.channels.consult,help,{mode:'readonly',staffRole:staff});
  channels.tickets=await text(guild,NAMES.channels.tickets,help,{mode:'readonly',staffRole:staff});

  channels.modlog=await text(guild,NAMES.channels.modlog,staffCat,{mode:'staff',staffRole:staff});
  channels.ticketlog=await text(guild,NAMES.channels.ticketlog,staffCat,{mode:'staff',staffRole:staff,topic:'Archivo privado de transcripts de tickets Discord y WhatsApp.'});
  return {staff,channels,categories:{info,cinema,community,help,staffCat}};
}
