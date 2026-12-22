require 'xcodeproj'
# Retain the team selected locally when regenerating references.
path = 'PowaiAR.xcodeproj'
teams = {}
if File.exist?(File.join(path,'project.pbxproj'))
  previous = Xcodeproj::Project.open(path).targets.find { |t| t.name == 'PowaiAR' }
  previous&.build_configurations&.each { |c| teams[c.name] = c.build_settings['DEVELOPMENT_TEAM'] }
end
p = Xcodeproj::Project.new(path)
t = p.new_target(:application, 'PowaiAR', :ios, '17.0')
Dir['*.swift'].sort.each { |f| t.source_build_phase.add_file_reference(p.main_group.new_file(f)) }
Dir['Resources/*'].sort.each { |f| t.resources_build_phase.add_file_reference(p.main_group.new_file(f)) }
t.build_configurations.each do |c|
  c.build_settings['DEVELOPMENT_TEAM'] = teams[c.name] if teams[c.name]
  c.build_settings.merge!({
    'INFOPLIST_KEY_CFBundleDisplayName'=>'Namma Space','ASSETCATALOG_COMPILER_APPICON_NAME'=>'AppIcon',
    'PRODUCT_BUNDLE_IDENTIFIER'=>'in.openbuilder.terraspace.PowaiPilot',
    'SWIFT_VERSION'=>'5.0','GENERATE_INFOPLIST_FILE'=>'YES','TARGETED_DEVICE_FAMILY'=>'1',
    'INFOPLIST_KEY_NSCameraUsageDescription'=>'Track phone movement in Testing and recognise landmarks in Live AR on this device.',
    'INFOPLIST_KEY_UISupportedInterfaceOrientations'=>'UIInterfaceOrientationPortrait',
    'INFOPLIST_KEY_UIApplicationSceneManifest_Generation'=>'YES',
    'INFOPLIST_KEY_UILaunchScreen_Generation'=>'YES',
    'CODE_SIGN_STYLE'=>'Automatic','CURRENT_PROJECT_VERSION'=>'1','MARKETING_VERSION'=>'0.1'
  })
end
p.save
p.recreate_user_schemes
Xcodeproj::XCScheme.share_scheme(p.path, 'PowaiAR')
