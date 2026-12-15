UPDATE `activity_log`
SET `category` = 'convert'
WHERE `action` IN ('convert_audio', 'convert')
  AND `category` IN ('job', 'book');
