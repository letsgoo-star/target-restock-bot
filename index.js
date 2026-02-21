require('dotenv').config();
const {
  Client, GatewayIntentBits, REST, Routes,
  SlashCommandBuilder, EmbedBuilder,
  ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle,
  PermissionsBitField, ChannelType
} = require('discord.js');
const fetch = require('node-fetch');
const cron = require('node-cron');
const fs = require('fs');
const { PRODUCTS, STORES } = require('./products.js');

// ── State (stored in state.json for persistence on Railway) ───────
const STATE_FILE = './state.json';
function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {}
  return { storeId: null, storeName: null, watchedIds: [], stockHistory: {}, channels: {} };
}
function saveState() {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}
let state = loadState();

// ── Discord client ─────────────────────────────────────────────────
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

// ── Slash commands ─────────────────────────────────────────────────
const commands = [
  new SlashCommandBuilder()
    .setName('setstore')
    .setDescription('Set which Target store to monitor')
    .addStringOption(opt =>
      opt.setName('search').setDescription('Search by city name (e.g. Seattle, Austin)').setRequired(true)),

  new SlashCommandBuilder()
    .setName('store')
    .setDescription('Show the currently selected Target store'),

  new SlashCommandBuilder()
    .setName('watch')
    .setDescription('Add a product to the watch list')
    .addStringOption(opt =>
      opt.setName('category').setDescription('Category').setRequired(true)
        .addChoices({ name: 'Pokemon Cards', value: 'pokemon' }, { name: 'Funko Pops', value: 'funko' })),

  new SlashCommandBuilder()
    .setName('unwatch')
    .setDescription('Remove a product from the watch list'),

  new SlashCommandBuilder()
    .setName('watchlist')
    .setDescription('Show everything currently being watched'),

  new SlashCommandBuilder()
    .setName('check')
    .setDescription('Run an immediate stock check right now'),

  new SlashCommandBuilder()
    .setName('products')
    .setDescription('List all available products to watch')
    .addStringOption(opt =>
      opt.setName('category').setDescription('Filter by category')
        .addChoices({ name: 'Pokemon Cards', value: 'pokemon' }, { name: 'Funko Pops', value: 'funko' }, { name: 'All', value: 'all' })),

  new SlashCommandBuilder()
    .setName('addproduct')
    .setDescription('Add a custom product by Target TCIN')
    .addStringOption(opt => opt.setName('tcin').setDescription('The TCIN number from the Target URL (e.g. 89515777)').setRequired(true))
    .addStringOption(opt => opt.setName('name').setDescription('Product name').setRequired(true))
    .addStringOption(opt => opt.setName('category').setDescription('Category').setRequired(true)
      .addChoices({ name: 'Pokemon Cards', value: 'pokemon' }, { name: 'Funko Pops', value: 'funko' }, { name: 'Other', value: 'other' })),

  new SlashCommandBuilder()
    .setName('setup')
    .setDescription('(Admin) Create #pokemon-alerts and #funko-alerts channels'),

  new SlashCommandBuilder()
    .setName('help')
    .setDescription('Show all available commands'),
].map(cmd => cmd.toJSON());

// ── Register commands on ready ─────────────────────────────────────
client.once('ready', async () => {
  console.log(`✅ Logged in as ${client.user.tag}`);

  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  try {
    await rest.put(Routes.applicationGuildCommands(client.user.id, process.env.GUILD_ID), { body: commands });
    console.log('✅ Slash commands registered');
  } catch (err) {
    console.error('❌ Failed to register commands:', err);
  }

  // Start the stock check cron job
  const interval = parseInt(process.env.CHECK_INTERVAL_MINUTES || '30');
  const cronExpr = `*/${interval} * * * *`;
  cron.schedule(cronExpr, () => {
    console.log('⏰ Running scheduled stock check...');
    runStockCheck(null);
  });
  console.log(`⏰ Stock check scheduled every ${interval} minutes`);
});

// ── Handle interactions ────────────────────────────────────────────
client.on('interactionCreate', async interaction => {
  if (interaction.isChatInputCommand()) await handleCommand(interaction);
  else if (interaction.isStringSelectMenu()) await handleSelect(interaction);
  else if (interaction.isButton()) await handleButton(interaction);
});

async function handleCommand(interaction) {
  const { commandName } = interaction;

  // ── /help ──────────────────────────────────────────────────────
  if (commandName === 'help') {
    const embed = new EmbedBuilder()
      .setColor(0xCC0000)
      .setTitle('🎯 Target Restock Notifier — Commands')
      .setDescription('Get notified when Pokemon cards and Funko Pops restock at your Target!')
      .addFields(
        { name: '🏪 `/setstore <city>`', value: 'Set which Target store to monitor', inline: false },
        { name: '🏪 `/store`', value: 'Show current store', inline: false },
        { name: '🔔 `/watch <category>`', value: 'Pick a product to start watching', inline: false },
        { name: '🔕 `/unwatch`', value: 'Remove a product from watching', inline: false },
        { name: '📋 `/watchlist`', value: 'See everything being watched', inline: false },
        { name: '🔍 `/check`', value: 'Run an immediate stock check', inline: false },
        { name: '📦 `/products [category]`', value: 'List all available products', inline: false },
        { name: '➕ `/addproduct <tcin> <name> <category>`', value: 'Add a custom product by TCIN', inline: false },
        { name: '⚙️ `/setup`', value: '(Admin) Create alert channels', inline: false },
      )
      .setFooter({ text: 'Checks every 30 minutes · Not affiliated with Target' });
    return interaction.reply({ embeds: [embed], ephemeral: true });
  }

  // ── /setup ─────────────────────────────────────────────────────
  if (commandName === 'setup') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
      return interaction.reply({ content: '❌ You need **Manage Channels** permission to run setup.', ephemeral: true });
    }
    await interaction.deferReply({ ephemeral: true });
    const guild = interaction.guild;

    // Create category
    let category;
    try {
      category = await guild.channels.create({
        name: '🎯 TARGET RESTOCK',
        type: ChannelType.GuildCategory,
      });
    } catch {}

    const channelDefs = [
      { key: 'general', name: 'restock-general', topic: 'General restock alerts and bot status' },
      { key: 'pokemon', name: 'pokemon-alerts', topic: '🔴 Pokemon card restock alerts' },
      { key: 'funko',   name: 'funko-alerts',   topic: '🎭 Funko Pop restock alerts' },
    ];

    for (const def of channelDefs) {
      if (!state.channels[def.key]) {
        try {
          const ch = await guild.channels.create({
            name: def.name,
            type: ChannelType.GuildText,
            topic: def.topic,
            parent: category?.id,
          });
          state.channels[def.key] = ch.id;
        } catch (err) {
          console.error(`Failed to create #${def.name}:`, err);
        }
      }
    }
    saveState();

    const embed = new EmbedBuilder()
      .setColor(0xCC0000)
      .setTitle('✅ Setup Complete!')
      .setDescription('Your Target Restock channels have been created!')
      .addFields(
        { name: '#restock-general', value: 'Bot status and commands', inline: true },
        { name: '#pokemon-alerts', value: 'Pokemon card alerts', inline: true },
        { name: '#funko-alerts', value: 'Funko Pop alerts', inline: true },
      )
      .addFields({ name: 'Next Steps', value: '1. Use `/setstore <city>` to pick your Target\n2. Use `/watch` to pick products\n3. Use `/check` to test it out!' });

    return interaction.editReply({ embeds: [embed] });
  }

  // ── /setstore ──────────────────────────────────────────────────
  if (commandName === 'setstore') {
    const query = interaction.options.getString('search').toLowerCase();
    const matches = STORES.filter(s =>
      s.name.toLowerCase().includes(query) || s.address.toLowerCase().includes(query)
    ).slice(0, 25);

    if (matches.length === 0) {
      return interaction.reply({ content: `❌ No Target stores found matching "${query}". Try a city name like "Seattle" or "Austin".`, ephemeral: true });
    }

    const menu = new StringSelectMenuBuilder()
      .setCustomId('select_store')
      .setPlaceholder('Choose your nearest Target...')
      .addOptions(matches.map(s => ({
        label: s.name,
        description: s.address.substring(0, 100),
        value: s.id,
      })));

    const row = new ActionRowBuilder().addComponents(menu);
    return interaction.reply({
      content: `Found **${matches.length}** store(s) matching "${query}". Pick yours:`,
      components: [row],
      ephemeral: true,
    });
  }

  // ── /store ─────────────────────────────────────────────────────
  if (commandName === 'store') {
    if (!state.storeId) {
      return interaction.reply({ content: '❌ No store set yet. Use `/setstore <city>` to pick one!', ephemeral: true });
    }
    const store = STORES.find(s => s.id === state.storeId);
    const embed = new EmbedBuilder()
      .setColor(0xCC0000)
      .setTitle('🏪 Current Target Store')
      .addFields(
        { name: 'Store', value: state.storeName, inline: false },
        { name: 'Address', value: store?.address || 'Unknown', inline: false },
        { name: 'Store ID', value: state.storeId, inline: true },
      );
    return interaction.reply({ embeds: [embed], ephemeral: true });
  }

  // ── /watch ─────────────────────────────────────────────────────
  if (commandName === 'watch') {
    const category = interaction.options.getString('category');
    const available = PRODUCTS.filter(p => p.category === category && !state.watchedIds.includes(p.id));

    if (available.length === 0) {
      return interaction.reply({ content: `✅ You're already watching all ${category === 'pokemon' ? 'Pokemon' : 'Funko'} products! Use \`/addproduct\` to add custom ones.`, ephemeral: true });
    }

    const menu = new StringSelectMenuBuilder()
      .setCustomId('select_watch')
      .setPlaceholder('Choose a product to watch...')
      .addOptions(available.slice(0, 25).map(p => ({
        label: p.name,
        description: `TCIN: ${p.tcin}`,
        value: p.id,
      })));

    const row = new ActionRowBuilder().addComponents(menu);
    return interaction.reply({ content: `Pick a **${category === 'pokemon' ? 'Pokemon Card' : 'Funko Pop'}** to watch:`, components: [row], ephemeral: true });
  }

  // ── /unwatch ───────────────────────────────────────────────────
  if (commandName === 'unwatch') {
    if (state.watchedIds.length === 0) {
      return interaction.reply({ content: '❌ You\'re not watching any products yet.', ephemeral: true });
    }

    const watched = PRODUCTS.filter(p => state.watchedIds.includes(p.id));
    const menu = new StringSelectMenuBuilder()
      .setCustomId('select_unwatch')
      .setPlaceholder('Choose a product to stop watching...')
      .addOptions(watched.map(p => ({
        label: p.name,
        description: p.category === 'pokemon' ? '🔴 Pokemon Cards' : '🎭 Funko Pop',
        value: p.id,
      })));

    const row = new ActionRowBuilder().addComponents(menu);
    return interaction.reply({ content: 'Pick a product to **stop watching**:', components: [row], ephemeral: true });
  }

  // ── /watchlist ─────────────────────────────────────────────────
  if (commandName === 'watchlist') {
    if (state.watchedIds.length === 0) {
      return interaction.reply({ content: '📋 Nothing on the watch list yet. Use `/watch` to add products!', ephemeral: true });
    }

    const watched = PRODUCTS.filter(p => state.watchedIds.includes(p.id));
    const pokemon = watched.filter(p => p.category === 'pokemon');
    const funko   = watched.filter(p => p.category === 'funko');
    const other   = watched.filter(p => p.category === 'other');

    const embed = new EmbedBuilder()
      .setColor(0xCC0000)
      .setTitle('📋 Watch List')
      .setDescription(`Monitoring **${watched.length}** product(s) at **${state.storeName || 'no store set'}**`);

    if (pokemon.length) embed.addFields({ name: '🔴 Pokemon Cards', value: pokemon.map(p => `• ${p.name}`).join('\n'), inline: false });
    if (funko.length)   embed.addFields({ name: '🎭 Funko Pops',    value: funko.map(p => `• ${p.name}`).join('\n'), inline: false });
    if (other.length)   embed.addFields({ name: '📦 Other',         value: other.map(p => `• ${p.name}`).join('\n'), inline: false });

    const lastChecked = Object.keys(state.stockHistory).length > 0 ? 'Recently' : 'Never';
    embed.setFooter({ text: `Last checked: ${lastChecked} · Auto-checks every 30 min` });

    return interaction.reply({ embeds: [embed], ephemeral: true });
  }

  // ── /products ──────────────────────────────────────────────────
  if (commandName === 'products') {
    const cat = interaction.options.getString('category') || 'all';
    const list = cat === 'all' ? PRODUCTS : PRODUCTS.filter(p => p.category === cat);

    const pokemon = list.filter(p => p.category === 'pokemon');
    const funko   = list.filter(p => p.category === 'funko');

    const embed = new EmbedBuilder()
      .setColor(0xCC0000)
      .setTitle('📦 Available Products')
      .setDescription('Use `/watch` to start tracking any of these.\nUse `/addproduct` to add your own by TCIN.');

    if (pokemon.length) embed.addFields({ name: '🔴 Pokemon Cards', value: pokemon.map(p => `• ${p.name} (\`${p.tcin}\`)`).join('\n'), inline: false });
    if (funko.length)   embed.addFields({ name: '🎭 Funko Pops',    value: funko.map(p => `• ${p.name} (\`${p.tcin}\`)`).join('\n'), inline: false });

    return interaction.reply({ embeds: [embed], ephemeral: true });
  }

  // ── /addproduct ────────────────────────────────────────────────
  if (commandName === 'addproduct') {
    const tcin = interaction.options.getString('tcin').replace(/\D/g, '');
    const name = interaction.options.getString('name');
    const category = interaction.options.getString('category');

    if (PRODUCTS.find(p => p.tcin === tcin)) {
      return interaction.reply({ content: `❌ TCIN \`${tcin}\` is already in the product list!`, ephemeral: true });
    }

    const newProduct = {
      id: 't' + tcin, tcin, name, category,
      url: `https://www.target.com/p/-/A-${tcin}`
    };
    PRODUCTS.push(newProduct);
    state.watchedIds.push(newProduct.id);
    saveState();

    return interaction.reply({
      content: `✅ Added **${name}** (TCIN: \`${tcin}\`) to the watch list!`,
      ephemeral: true
    });
  }

  // ── /check ─────────────────────────────────────────────────────
  if (commandName === 'check') {
    if (!state.storeId) {
      return interaction.reply({ content: '❌ No store set! Use `/setstore <city>` first.', ephemeral: true });
    }
    if (state.watchedIds.length === 0) {
      return interaction.reply({ content: '❌ Nothing on the watch list! Use `/watch` to add products.', ephemeral: true });
    }

    await interaction.reply({ content: '🔍 Checking stock now... this may take a moment.', ephemeral: true });
    const results = await runStockCheck(interaction);
    if (results) {
      await interaction.editReply({ content: `✅ Stock check complete! Found **${results.inStock}** item(s) in stock out of **${results.total}** checked. Check the alert channels for details.` });
    }
  }
}

// ── Handle select menus ────────────────────────────────────────────
async function handleSelect(interaction) {
  if (interaction.customId === 'select_store') {
    const storeId = interaction.values[0];
    const store = STORES.find(s => s.id === storeId);
    state.storeId = storeId;
    state.storeName = store.name;
    saveState();

    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('✅ Store Set!')
      .setDescription(`Now monitoring **${store.name}**`)
      .addFields({ name: 'Address', value: store.address }, { name: 'Store ID', value: storeId });

    return interaction.update({ content: '', embeds: [embed], components: [] });
  }

  if (interaction.customId === 'select_watch') {
    const productId = interaction.values[0];
    const product = PRODUCTS.find(p => p.id === productId);
    if (!state.watchedIds.includes(productId)) state.watchedIds.push(productId);
    saveState();

    return interaction.update({
      content: `🔔 Now watching **${product.name}**! You'll be notified when it restocks.`,
      components: []
    });
  }

  if (interaction.customId === 'select_unwatch') {
    const productId = interaction.values[0];
    const product = PRODUCTS.find(p => p.id === productId);
    state.watchedIds = state.watchedIds.filter(id => id !== productId);
    saveState();

    return interaction.update({
      content: `🔕 Stopped watching **${product.name}**.`,
      components: []
    });
  }
}

// ── Handle buttons ─────────────────────────────────────────────────
async function handleButton(interaction) {
  // Reserved for future use
}

// ── Stock checking ─────────────────────────────────────────────────
async function checkProduct(tcin, storeId) {
  const url = `https://redsky.target.com/redsky_aggregations/v1/web/pdp_client_v1?key=9f36aeafbe60771e321a7cc95a78140772ab3e96&tcin=${tcin}&store_id=${storeId}&pricing_store_id=${storeId}`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      timeout: 10000,
    });
    if (!res.ok) return { status: 'error', code: res.status };

    const json = await res.json();
    const fulfillment = json?.data?.product?.fulfillment;
    const storeOpt = fulfillment?.store_options?.[0];
    const qty = storeOpt?.location_available_to_promise_quantity;
    const orderable = storeOpt?.orderable_quantity_details?.is_orderable;

    let inStock = false;
    if (qty !== undefined) inStock = qty > 0;
    else if (orderable !== undefined) inStock = orderable;

    return { status: inStock ? 'in_stock' : 'out_of_stock' };
  } catch (err) {
    return { status: 'error', message: err.message };
  }
}

async function runStockCheck(interaction) {
  if (!state.storeId || state.watchedIds.length === 0) return null;

  const watched = PRODUCTS.filter(p => state.watchedIds.includes(p.id));
  const newAlerts = [];
  let inStockCount = 0;

  for (const product of watched) {
    const result = await checkProduct(product.tcin, state.storeId);
    const prevStatus = state.stockHistory[product.id];

    if (result.status === 'in_stock') inStockCount++;

    // Alert if just came back in stock
    if (result.status === 'in_stock' && prevStatus !== 'in_stock') {
      newAlerts.push(product);
    }

    state.stockHistory[product.id] = result.status;

    // Small delay between requests to avoid rate limiting
    await new Promise(r => setTimeout(r, 1500));
  }

  saveState();

  // Send alerts to Discord channels
  if (newAlerts.length > 0) {
    const guild = client.guilds.cache.get(process.env.GUILD_ID);
    if (guild) {
      for (const product of newAlerts) {
        await sendRestockAlert(guild, product);
      }
    }
  }

  return { inStock: inStockCount, total: watched.length };
}

async function sendRestockAlert(guild, product) {
  const channelKey = product.category === 'pokemon' ? 'pokemon' : product.category === 'funko' ? 'funko' : 'general';
  const channelId = state.channels[channelKey] || state.channels.general;

  if (!channelId) {
    console.warn('No alert channel configured. Run /setup first.');
    return;
  }

  const channel = guild.channels.cache.get(channelId);
  if (!channel) return;

  const emoji = product.category === 'pokemon' ? '🔴' : '🎭';
  const color = product.category === 'pokemon' ? 0xFF0000 : 0x5865F2;

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(`${emoji} RESTOCK ALERT — ${product.name}`)
    .setDescription(`**${product.name}** is now **IN STOCK** at ${state.storeName}!`)
    .addFields(
      { name: '🏪 Store', value: state.storeName, inline: true },
      { name: '📦 Product', value: product.name, inline: false },
      { name: '🔗 Target Link', value: `[View on Target.com](${product.url})`, inline: false },
    )
    .setTimestamp()
    .setFooter({ text: 'Target Restock Notifier · Hurry, stock goes fast!' });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('View on Target.com')
      .setStyle(ButtonStyle.Link)
      .setURL(product.url)
      .setEmoji('🎯')
  );

  try {
    await channel.send({ content: '@everyone 🚨 **RESTOCK ALERT!**', embeds: [embed], components: [row] });
    console.log(`✅ Sent restock alert for ${product.name}`);
  } catch (err) {
    console.error(`❌ Failed to send alert for ${product.name}:`, err);
  }
}

// ── Start bot ──────────────────────────────────────────────────────
client.login(process.env.DISCORD_TOKEN).catch(err => {
  console.error('❌ Failed to log in:', err.message);
  process.exit(1);
});
