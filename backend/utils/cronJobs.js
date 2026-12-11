
const cron = require('node-cron');
const User = require('../models/User');
const emailService = require('../services/emailService');

// Daily reminder prompts
const journalPrompts = [
  "What made you smile today? What challenged you?",
  "What are you grateful for right now?",
  "What did you learn about yourself today?",
  "How did you step out of your comfort zone today?",
  "What's one thing you'd like to improve tomorrow?",
  "Who or what inspired you today?",
  "What's a small win you achieved today?",
  "How did you practice self-care today?"
];

// ═══════════════════════════════════════════════════════════
// ⏰ DAILY REMINDER CRON JOB
// Runs every day at each user's preferred time
// ═══════════════════════════════════════════════════════════
const setupDailyReminders = () => {
  
  // Run every hour to check for users
  cron.schedule('0 * * * *', async () => {
    try {
      const currentHour = new Date().getHours();
      const currentTime = `${currentHour.toString().padStart(2, '0')}:00`;

      console.log(`⏰ Checking for daily reminders at ${currentTime}`);

      // Find users who want reminders at this time
      const users = await User.find({
        'settings.dailyReminder': true,
        'settings.reminderTime': currentTime
      });

      console.log(`📧 Found ${users.length} users for reminders`);

      // Send reminders
      for (const user of users) {
        const randomPrompt = journalPrompts[Math.floor(Math.random() * journalPrompts.length)];
        
        emailService.sendDailyReminder(user, randomPrompt).catch(err => {
          console.error(`Failed to send reminder to ${user.email}:`, err);
        });
      }

    } catch (error) {
      console.error('Daily reminder cron error:', error);
    }
  });

  console.log('✅ Daily reminder cron job initialized');
};

// ═══════════════════════════════════════════════════════════
// 📊 WEEKLY SUMMARY CRON JOB
// Runs every Monday at 9 AM
// ═══════════════════════════════════════════════════════════
const setupWeeklySummary = () => {
  
  // Every Monday at 9:00 AM
  cron.schedule('0 9 * * 1', async () => {
    try {
      console.log('📊 Generating weekly summaries...');

      const Entry = require('../models/Entry');
      const Goal = require('../models/Goal');
      const PomodoroSession = require('../models/PomodoroSession');

      const weekAgo = new Date();
      weekAgo.setDate(weekAgo.getDate() - 7);

      const [entryStats, pomodoroStats, goalStats] = await Promise.all([
        Entry.aggregate([
          { $match: { createdAt: { $gte: weekAgo } } },
          {
            $group: {
              _id: { user: '$user', mood: '$mood' },
              count: { $sum: 1 },
              xpEarned: { $sum: '$xpAwarded' }
            }
          },
          {
            $group: {
              _id: '$_id.user',
              entriesCount: { $sum: '$count' },
              xpEarned: { $sum: '$xpEarned' },
              moodCounts: { $push: { mood: '$_id.mood', count: '$count' } }
            }
          }
        ]),
        PomodoroSession.aggregate([
          { $match: { completed: true, createdAt: { $gte: weekAgo } } },
          { $group: { _id: '$user', count: { $sum: 1 } } }
        ]),
        Goal.aggregate([
          { $match: { updatedAt: { $gte: weekAgo } } },
          {
            $group: {
              _id: '$user',
              total: { $sum: 1 },
              completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } }
            }
          }
        ])
      ]);

      const entriesByUser = new Map(entryStats.map(stat => [stat._id.toString(), stat]));
      const pomodorosByUser = new Map(pomodoroStats.map(stat => [stat._id.toString(), stat.count]));
      const goalsByUser = new Map(goalStats.map(stat => [stat._id.toString(), stat]));
      const moodEmojis = {
        amazing: '🤩', happy: '😊', neutral: '😐', sad: '😢',
        angry: '😠', anxious: '😰', stressed: '😓', excited: '🤗'
      };
      const weekEnd = new Date();
      const batchSize = 10;
      let batch = [];

      const sendSummary = async (user) => {
        const userId = user._id.toString();
        const entries = entriesByUser.get(userId);
        const moods = entries?.moodCounts || [];
        const topMood = moods.reduce(
          (top, mood) => mood.count > top.count ? mood : top,
          { mood: 'happy', count: 0 }
        );
        const goals = goalsByUser.get(userId) || { total: 0, completed: 0 };
        const pomodoros = pomodorosByUser.get(userId) || 0;
        const entriesCount = entries?.entriesCount || 0;
        const achievements = [];

        if (user.streak >= 7) achievements.push(`Maintained ${user.streak}-day streak!`);
        if (entriesCount >= 5) achievements.push('Created 5+ journal entries');
        if (pomodoros >= 10) achievements.push('Completed 10+ pomodoro sessions');

        await emailService.sendWeeklySummaryEmail(user, {
          weekStart: weekAgo.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
          weekEnd: weekEnd.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
          entriesCount,
          pomodoroCount: pomodoros,
          goalsProgress: `${goals.completed}/${goals.total}`,
          xpEarned: entries?.xpEarned || 0,
          topMood: {
            emoji: moodEmojis[topMood.mood] || '😊',
            label: topMood.mood,
            count: topMood.count
          },
          achievements
        });
      };

      const sendBatch = async () => {
        await Promise.all(batch.map(async (user) => {
          try {
            await sendSummary(user);
          } catch (err) {
            console.error(`Failed to send weekly summary to ${user.email}:`, err);
          }
        }));
        batch = [];
      };

      const users = User.find({ 'settings.emailNotifications': true })
        .select('name email streak')
        .lean()
        .cursor();

      for await (const user of users) {
        batch.push(user);
        if (batch.length >= batchSize) await sendBatch();
      }
      if (batch.length) await sendBatch();

      console.log('✅ Weekly summaries sent');

    } catch (error) {
      console.error('Weekly summary cron error:', error);
    }
  });

  console.log('✅ Weekly summary cron job initialized');
};

module.exports = {
  setupDailyReminders,
  setupWeeklySummary
};